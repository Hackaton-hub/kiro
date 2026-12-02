import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Action, Verdict } from '@phantom/core';
import { runScan } from '../src/scan.js';
import { fakeCheck } from './scanHelpers.js';

const arbAction: fc.Arbitrary<Action> = fc.constantFrom('ALLOW', 'REVIEW', 'BLOCK');
// Distinct, registry-style names so the parser keeps every dependency.
const arbNames = fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9-]{2,12}$/), { minLength: 0, maxLength: 12 });
const arbManifest = arbNames.chain((names) =>
  fc.record({
    names: fc.constant(names),
    actions: fc.array(arbAction, { minLength: names.length, maxLength: names.length }),
    kind: fc.constantFrom<Array<'package.json' | 'requirements.txt' | 'pyproject.toml'>>('package.json', 'requirements.txt', 'pyproject.toml'),
  }),
);

function manifestText(kind: string, names: string[]): string {
  if (kind === 'package.json') return JSON.stringify({ dependencies: Object.fromEntries(names.map((n) => [n, '^1.0.0'])) });
  if (kind === 'requirements.txt') return names.map((n) => `${n}==1.0.0`).join('\n');
  return `[project]\nname = "demo"\ndependencies = [${names.map((n) => `"${n}>=1"`).join(', ')}]\n`;
}

const RANK: Record<Action, number> = { ALLOW: 0, REVIEW: 1, BLOCK: 2 };

describe('scan properties', () => {
  it('returns one verdict per dependency, in manifest order, and exits with the worst action', async () => {
    await fc.assert(
      fc.asyncProperty(arbManifest, async ({ names, actions, kind }) => {
        const map: Record<string, Action> = {};
        names.forEach((n, i) => (map[n] = actions[i] as Action));
        const fake = fakeCheck(map);
        const r = await runScan(
          { path: kind, json: true, demo: false },
          { check: fake.check, readFile: async () => manifestText(kind, names) },
        );
        const verdicts = JSON.parse(r.stdout) as Verdict[];
        expect(verdicts.map((v) => v.package.name)).toEqual(names);
        expect(fake.calls).toHaveLength(names.length);
        const worst = Math.max(0, ...actions.map((a) => RANK[a]));
        expect(r.exitCode).toBe(worst);
      }),
    );
  });

  it('text output has one summary line per dependency and a detail block per non-ALLOW', async () => {
    await fc.assert(
      fc.asyncProperty(arbManifest, async ({ names, actions, kind }) => {
        fc.pre(names.length > 0);
        const map: Record<string, Action> = {};
        names.forEach((n, i) => (map[n] = actions[i] as Action));
        const r = await runScan(
          { path: kind, json: false, demo: false },
          { check: fakeCheck(map).check, readFile: async () => manifestText(kind, names) },
        );
        const summary = (r.stdout.split('\n\n')[0] as string).trimEnd();
        expect(summary.split('\n')).toHaveLength(names.length);
        const detailed = (r.stdout.match(/PHANTOM IMPORTS/g) ?? []).length;
        expect(detailed).toBe(actions.filter((a) => a !== 'ALLOW').length);
      }),
    );
  });

  it('never throws and never exits 0 when a check rejects', async () => {
    await fc.assert(
      fc.asyncProperty(arbNames.filter((n) => n.length > 0), fc.nat(), async (names, pick) => {
        const bad = names[pick % names.length] as string;
        const r = await runScan(
          { path: 'package.json', json: false, demo: false },
          {
            check: async (ref) => {
              if (ref.name === bad) throw new Error('boom');
              return fakeCheck().check(ref, { now: new Date(), offline: true, timeoutMs: 1 });
            },
            readFile: async () => manifestText('package.json', names),
          },
        );
        expect(r.exitCode).toBe(2);
      }),
    );
  });

  it('never throws on arbitrary file content', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.constantFrom('package.json', 'requirements.txt', 'pyproject.toml'), async (text, path) => {
        const r = await runScan({ path, json: false, demo: false }, { check: fakeCheck().check, readFile: async () => text });
        expect([0, 1, 2, 3]).toContain(r.exitCode);
      }),
    );
  });
});
