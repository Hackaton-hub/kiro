import fc from 'fast-check';
import { describe, it } from 'vitest';
import { normalize } from '../../src/normalize.js';
import { dedupe, type ExtractedName } from '../../src/seance/extractor.js';
import type { Ecosystem } from '../../src/types.js';

const NUM_RUNS = 100;

// Small alphabet so that different spellings collide on the same normalized name.
const rawName = fc
  .array(fc.constantFrom('a', 'b', 'A', 'B', '-', '_', '.'), { minLength: 1, maxLength: 5 })
  .map((chars) => `demo${chars.join('')}`);

const extractedName: fc.Arbitrary<ExtractedName> = fc
  .tuple(fc.constantFrom<Ecosystem>('npm', 'pypi'), rawName)
  .map(([ecosystem, raw]) => ({ ecosystem, raw, normalizedName: normalize(ecosystem, raw) }));

const names = fc.array(extractedName, { maxLength: 20 });

describe('dedupe: properties', () => {
  it('gives the same result for any input order', () => {
    // Feature: s4-seance, Property 1: Deduplication is stable and idempotent
    // **Validates: Requirements 3.5, 10.3**
    fc.assert(
      fc.property(
        names.chain((list) => fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length, maxLength: list.length }))),
        ([list, permutation]) => {
          const a = dedupe(list);
          const b = dedupe(permutation);
          return JSON.stringify(a) === JSON.stringify(b);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('is idempotent and keeps one entry per (ecosystem, normalizedName)', () => {
    // Feature: s4-seance, Property 1: Deduplication is stable and idempotent
    // **Validates: Requirements 3.5, 10.3**
    fc.assert(
      fc.property(names, (list) => {
        const once = dedupe(list);
        const twice = dedupe(once);
        const keys = once.map((n) => `${n.ecosystem}:${n.normalizedName}`);
        return JSON.stringify(once) === JSON.stringify(twice) && new Set(keys).size === keys.length;
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
