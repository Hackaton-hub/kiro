import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { grimoireProviderFactory } from '../../src/providers/grimoire.js';
import { hashGhost } from '../../src/seance/grimoireBuilder.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

const ctx: CheckContext = {
  now: new Date('2026-11-30T10:00:00.000Z'),
  offline: true,
  timeoutMs: 4000,
};

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'grimoire-prop-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ecosystemArb = fc.constantFrom<Ecosystem>('npm', 'pypi');
const nameArb = fc.stringMatching(/^demo-[a-z]{1,10}$/);

const refArb: fc.Arbitrary<PackageRef> = fc
  .tuple(ecosystemArb, nameArb)
  .map(([ecosystem, name]) => ({ ecosystem, name, normalizedName: name, source: 'cli' as const }));

const entryArb = (hashes: fc.Arbitrary<string>) =>
  fc.record({
    hash: hashes,
    ecosystem: ecosystemArb,
    models: fc.array(fc.constantFrom('model-a', 'model-b', 'model-c'), { maxLength: 3 }),
    count: fc.nat(10),
    firstAbsentAt: fc.constantFrom('2026-11-29T22:00:00.000Z', 'not-a-date'),
  });

// Either an arbitrary string, a well-formed Grimoire (possibly containing the
// ref's hash) or a mutated JSON document.
const contentArb = (ref: PackageRef): fc.Arbitrary<string> =>
  fc.oneof(
    fc.string(),
    fc.json(),
    fc
      .record({
        version: fc.constantFrom('1', 'x'),
        generatedAt: fc.constantFrom('2026-11-29T22:00:00.000Z', 'garbage'),
        entries: fc.array(
          entryArb(fc.oneof(fc.constant(hashGhost(ref.ecosystem, ref.normalizedName)), fc.hexaString())),
          { maxLength: 5 },
        ),
      })
      .map((f) => JSON.stringify(f)),
  );

describe('grimoireProvider properties', () => {
  // Feature: s4-seance, Property 8: Providers only emit their own organ and never throw
  // Validates: Requirements 7.3, 7.4, 10.1
  it('never throws and only emits well-formed grimoire signals', async () => {
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        refArb.chain((ref) => fc.tuple(fc.constant(ref), contentArb(ref), fc.boolean())),
        async ([ref, content, missing]) => {
          const path = join(dir, `g-${n++}.json`);
          if (!missing) await writeFile(path, content, 'utf8');
          const provider = grimoireProviderFactory({ path });
          const signals = await provider.collect(ref, ctx);
          if (signals.length > 1) return false;
          return signals.every(
            (s) =>
              s.organ === 'grimoire' && s.id === 'grimoire.known_ghost' && s.evidence.length >= 1,
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
