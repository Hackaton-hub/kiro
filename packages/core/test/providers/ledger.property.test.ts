import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerProviderFactory } from '../../src/providers/ledger.js';
import { hashGhost } from '../../src/seance/grimoireBuilder.js';
import { fixturePath } from '../../src/seance/existenceChecker.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

const NOW = new Date('2026-11-30T10:00:00.000Z');

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ledger-prop-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ecosystemArb = fc.constantFrom<Ecosystem>('npm', 'pypi');
const nameArb = fc.stringMatching(/^demo-[a-z]{1,10}$/);
const refArb: fc.Arbitrary<PackageRef> = fc
  .tuple(ecosystemArb, nameArb)
  .map(([ecosystem, name]) => ({ ecosystem, name, normalizedName: name, source: 'cli' as const }));

type GrimoireKind = 'listed' | 'listed-bad-date' | 'not-listed' | 'invalid-json' | 'missing';
const grimoireKindArb = fc.constantFrom<GrimoireKind>(
  'listed',
  'listed-bad-date',
  'not-listed',
  'invalid-json',
  'missing',
);

type Behaviour = 'fetch-200' | 'fetch-404' | 'fetch-500' | 'fetch-throw' | 'fetch-hang';
type FixtureKind = 'f200' | 'f404' | 'f500' | 'garbage' | 'absent' | 'no-dir';
type Mode =
  | { offline: false; behaviour: Behaviour }
  | { offline: true; fixture: FixtureKind };

const modeArb: fc.Arbitrary<Mode> = fc.oneof(
  fc
    .constantFrom<Behaviour>('fetch-200', 'fetch-404', 'fetch-500', 'fetch-throw', 'fetch-hang')
    .map((behaviour) => ({ offline: false as const, behaviour })),
  fc
    .constantFrom<FixtureKind>('f200', 'f404', 'f500', 'garbage', 'absent', 'no-dir')
    .map((fixture) => ({ offline: true as const, fixture })),
);

function makeFetch(behaviour: Behaviour): typeof fetch {
  return vi.fn((_url: unknown, init?: RequestInit) => {
    switch (behaviour) {
      case 'fetch-200':
        return Promise.resolve(new Response(null, { status: 200 }));
      case 'fetch-404':
        return Promise.resolve(new Response(null, { status: 404 }));
      case 'fetch-500':
        return Promise.resolve(new Response(null, { status: 500 }));
      case 'fetch-throw':
        return Promise.reject(new Error('network down'));
      case 'fetch-hang':
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
    }
  }) as unknown as typeof fetch;
}

async function writeGrimoire(path: string, kind: GrimoireKind, ref: PackageRef): Promise<void> {
  if (kind === 'missing') return;
  if (kind === 'invalid-json') {
    await writeFile(path, '{ "entries": [', 'utf8');
    return;
  }
  const hash =
    kind === 'not-listed' ? hashGhost(ref.ecosystem, `${ref.normalizedName}-other`) : hashGhost(ref.ecosystem, ref.normalizedName);
  const entry = {
    hash,
    ecosystem: ref.ecosystem,
    models: ['model-a'],
    count: 1,
    firstAbsentAt: kind === 'listed-bad-date' ? 'not-a-date' : '2026-11-26T09:00:00.000Z',
  };
  await writeFile(
    path,
    JSON.stringify({ version: '1', generatedAt: '2026-11-29T22:30:00.000Z', entries: [entry] }),
    'utf8',
  );
}

async function writeFixture(fixturesDir: string, kind: FixtureKind, ref: PackageRef): Promise<void> {
  if (kind === 'absent' || kind === 'no-dir') return;
  const file = fixturePath(fixturesDir, ref.ecosystem, ref.normalizedName);
  await mkdir(join(fixturesDir, 'registry'), { recursive: true });
  const body =
    kind === 'garbage' ? 'not json' : JSON.stringify({ status: kind === 'f200' ? 200 : kind === 'f404' ? 404 : 500 });
  await writeFile(file, body, 'utf8');
}

let run = 0;

describe('ledgerProvider (property)', () => {
  it('never throws and only emits its own organ', async () => {
    // Feature: s4-seance, Property 8: Providers only emit their own organ and never throw
    // **Validates: Requirements 8.3, 8.4, 8.5, 10.1**
    await fc.assert(
      fc.asyncProperty(refArb, grimoireKindArb, modeArb, async (ref, kind, mode) => {
        const runDir = join(dir, `run-${run++}`);
        await mkdir(runDir, { recursive: true });
        const grimoirePath = join(runDir, 'grimoire.json');
        const fixturesDir = join(runDir, 'fixtures');
        await writeGrimoire(grimoirePath, kind, ref);

        const fetchImpl = mode.offline ? makeFetch('fetch-200') : makeFetch(mode.behaviour);
        if (mode.offline) await writeFixture(fixturesDir, mode.fixture, ref);

        const ctx: CheckContext = {
          now: NOW,
          offline: mode.offline,
          timeoutMs: 20,
          fixturesDir: mode.offline && mode.fixture === 'no-dir' ? undefined : fixturesDir,
        };
        const provider = ledgerProviderFactory({
          grimoirePath,
          existence: { fetchImpl, cache: new Map() },
        });

        const signals = await provider.collect(ref, ctx);

        // Offline mode must never touch the network.
        if (mode.offline) expect(fetchImpl).not.toHaveBeenCalled();

        expect(signals.length).toBeLessThanOrEqual(1);
        for (const s of signals) {
          expect(s.organ).toBe('ledger');
          expect(s.id).toBe('ledger.absent_then_published');
          expect(s.evidence.length).toBeGreaterThanOrEqual(1);
          expect(s.evidence.every((e) => e.source.length > 0)).toBe(true);
        }

        const exists = mode.offline ? mode.fixture === 'f200' : mode.behaviour === 'fetch-200';
        const listed = kind === 'listed';
        // A signal needs a usable Grimoire entry AND a verified "exists now";
        // unverified or absent checks never produce one.
        expect(signals.length).toBe(listed && exists ? 1 : 0);
      }),
      { numRuns: 100 },
    );
  });
});
