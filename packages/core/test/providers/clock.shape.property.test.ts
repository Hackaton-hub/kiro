import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clockProviderFactory } from '../../src/providers/clock.js';
import { fixturePath } from '../../src/seance/existenceChecker.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'clock-shape-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ecosystemArb = fc.constantFrom<Ecosystem>('npm', 'pypi');
const nameArb = fc.stringMatching(/^demo-[a-z]{1,10}$/);
const refArb: fc.Arbitrary<PackageRef> = fc
  .tuple(ecosystemArb, nameArb)
  .map(([ecosystem, name]) => ({ ecosystem, name, normalizedName: name, source: 'cli' as const }));

const cutoffArb = fc
  .tuple(fc.integer({ min: 2020, max: 2026 }), fc.integer({ min: 1, max: 12 }))
  .map(([y, m]) => `${y}-${String(m).padStart(2, '0')}`);

const rowArb = fc.record({
  model: fc.stringMatching(/^[a-z]{3,8}\/[a-z0-9-]{3,10}$/),
  provider: fc.constantFrom('openai', 'alibaba'),
  cutoff: cutoffArb,
  source: fc.stringMatching(/^[a-z]{3,10}$/).map((s) => `https://${s}.example.invalid/model-card`),
});

// Creation dates strictly after every possible cutoff (max 2026-12), so a signal is always emitted.
const lateDateArb = fc.date({
  min: new Date('2027-01-01T00:00:00.000Z'),
  max: new Date('2035-12-31T23:59:59.999Z'),
  noInvalidDate: true,
});
const nowArb = fc.date({
  min: new Date('2026-01-01T00:00:00.000Z'),
  max: new Date('2035-12-31T23:59:59.999Z'),
  noInvalidDate: true,
});

describe('Feature: s5-clock, Property 2: Emitted signals are well formed and cite their source', () => {
  it('emits one weak, cited, verdict-free clock signal for any late package', async () => {
    await fc.assert(
      fc.asyncProperty(
        refArb,
        fc.array(rowArb, { minLength: 1, maxLength: 4 }),
        fc.option(fc.nat({ max: 3 }), { nil: undefined }),
        lateDateArb,
        nowArb,
        async (ref, rows, modelIndex, created, now) => {
          // Unique model ids so the selected row is unambiguous.
          const unique = rows.map((row, i) => ({ ...row, model: `${row.model}-${i}` }));
          const selected = modelIndex === undefined ? undefined : unique[modelIndex % unique.length];
          const expectedRow =
            selected ??
            unique.reduce((best, row) => (row.cutoff > best.cutoff ? row : best), unique[0]!);

          const dataPath = join(dir, 'clock.json');
          await writeFile(dataPath, JSON.stringify(unique), 'utf8');
          const registryFile = fixturePath(dir, ref.ecosystem, ref.normalizedName);
          await mkdir(dirname(registryFile), { recursive: true });
          await writeFile(
            registryFile,
            JSON.stringify({
              status: 200,
              weeklyDownloads: 0,
              body: { time: { created: created.toISOString() } },
            }),
            'utf8',
          );

          const ctx: CheckContext = {
            now,
            offline: true,
            timeoutMs: 4000,
            fixturesDir: dir,
            ...(selected !== undefined ? { model: selected.model } : {}),
          };
          const signals = await clockProviderFactory({ clockDataPath: dataPath }).collect(ref, ctx);

          expect(signals).toHaveLength(1);
          const signal = signals[0]!;
          expect(signal.id).toBe('clock.born_after_cutoff');
          expect(signal.organ).toBe('clock');
          expect(signal.strength).toBe('weak');
          for (const forbidden of ['verdict', 'action', 'diagnosis']) {
            expect(signal).not.toHaveProperty(forbidden);
          }

          expect(signal.summary).toContain(ref.name);
          expect(signal.summary).toContain(created.toISOString().slice(0, 10));
          expect(signal.summary).toContain(expectedRow.cutoff);

          const nowIso = now.toISOString();
          expect(signal.evidence.length).toBeGreaterThanOrEqual(1);
          expect(signal.evidence.some((e) => e.source === expectedRow.source)).toBe(true);
          expect(signal.evidence.some((e) => e.value === expectedRow.cutoff)).toBe(true);
          expect(signal.evidence.some((e) => e.value === created.toISOString())).toBe(true);
          for (const e of signal.evidence) expect(e.observedAt).toBe(nowIso);
        },
      ),
      { numRuns: 100 },
    );
  });
});
