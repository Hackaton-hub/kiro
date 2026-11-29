import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { clockProviderFactory, cutoffEnd } from '../../src/providers/clock.js';
import { fixturePath } from '../../src/seance/existenceChecker.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

const NOW = new Date('2026-11-30T10:00:00.000Z');

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'clock-threshold-'));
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
  .tuple(fc.integer({ min: 2000, max: 2100 }), fc.integer({ min: 1, max: 12 }))
  .map(([year, month]) => `${year}-${String(month).padStart(2, '0')}`);

// Offsets in ms around the end of the cutoff month, with the boundary values always represented.
const DAY_MS = 86_400_000;
const offsetArb = fc.oneof(
  fc.constantFrom(-1, 0, 1),
  fc.integer({ min: -400 * DAY_MS, max: 400 * DAY_MS }),
);

describe('Feature: s5-clock, Property 1: Cutoff threshold decides the signal', () => {
  it('emits one signal iff creation is strictly later than the end of the cutoff month', async () => {
    // **Validates: Requirements 1.3, 1.4, 8.3**
    await fc.assert(
      fc.asyncProperty(refArb, cutoffArb, offsetArb, async (ref, cutoff, offset) => {
        const end = cutoffEnd(cutoff);
        if (end === undefined) throw new Error(`generator produced invalid cutoff ${cutoff}`);
        const created = new Date(end.getTime() + offset);

        const clockDataPath = join(dir, 'clock.json');
        await writeFile(
          clockDataPath,
          JSON.stringify([
            { model: 'demo/model', provider: 'demo', cutoff, source: 'https://example.invalid/m' },
          ]),
        );
        const file = fixturePath(dir, ref.ecosystem, ref.normalizedName);
        await mkdir(join(dir, 'registry'), { recursive: true });
        await writeFile(
          file,
          JSON.stringify({
            status: 200,
            weeklyDownloads: 0,
            body: { time: { created: created.toISOString() } },
          }),
        );

        const ctx: CheckContext = { now: NOW, offline: true, timeoutMs: 4000, fixturesDir: dir };
        const signals = await clockProviderFactory({ clockDataPath }).collect(ref, ctx);

        if (offset > 0) {
          return (
            signals.length === 1 &&
            signals[0]?.id === 'clock.born_after_cutoff' &&
            signals[0].strength === 'weak'
          );
        }
        return signals.length === 0;
      }),
      { numRuns: 100 },
    );
  });
});
