import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cutoffEnd, validRows } from '../../src/providers/clock.js';

// Independent oracle: YYYY-MM with a month from 01 to 12.
const isValidCutoff = (value: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

const pad = (n: number, width: number): string => String(n).padStart(width, '0');

// Mix of valid and near-valid strings so both branches are exercised.
const cutoffLike = fc.oneof(
  fc.string(),
  fc
    .tuple(fc.integer({ min: 0, max: 9999 }), fc.integer({ min: 0, max: 99 }))
    .map(([year, month]) => `${pad(year, 4)}-${pad(month, 2)}`),
  fc
    .tuple(fc.integer({ min: 0, max: 99999 }), fc.integer({ min: 0, max: 100 }))
    .map(([year, month]) => `${year}-${month}`),
  fc.constantFrom('2024-06', '2024-6', '2024-13', '2024-00', '2024-12 ', ' 2024-01', '2024-01\n'),
);

const rowLike = fc.record(
  {
    model: fc.oneof(fc.string(), fc.integer(), fc.constant(null)),
    provider: fc.oneof(fc.string(), fc.integer(), fc.constant(null)),
    cutoff: fc.oneof(cutoffLike, fc.integer(), fc.constant(null)),
    source: fc.oneof(fc.string(), fc.integer(), fc.constant(null)),
  },
  { requiredKeys: [] },
);

const isStringRow = (item: unknown): boolean => {
  if (typeof item !== 'object' || item === null) return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r['model'] === 'string' &&
    typeof r['provider'] === 'string' &&
    typeof r['cutoff'] === 'string' &&
    typeof r['source'] === 'string' &&
    isValidCutoff(r['cutoff'])
  );
};

describe('Feature: s5-clock, Property 4: Cutoff validation', () => {
  /** **Validates: Requirements 4.5, 6.1** */
  it('cutoffEnd returns a date if and only if the string is YYYY-MM with month 01 to 12', () => {
    fc.assert(
      fc.property(cutoffLike, (value) => {
        const end = cutoffEnd(value);
        expect(end !== undefined).toBe(isValidCutoff(value));
        if (end !== undefined) {
          expect(Number.isNaN(end.getTime())).toBe(false);
          // The end of a month is its last millisecond.
          expect(end.getUTCDate()).toBeGreaterThanOrEqual(28);
          expect(end.getUTCHours()).toBe(23);
          expect(end.getUTCMilliseconds()).toBe(999);
          expect(end.getUTCMonth() + 1).toBe(Number(value.slice(5, 7)));
        }
      }),
      { numRuns: 200 },
    );
  });

  /** **Validates: Requirements 4.5, 6.1** */
  it('validRows keeps only rows with four string fields and a valid cutoff', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(rowLike, fc.jsonValue(), fc.anything()), { maxLength: 20 }),
        (items) => {
          const rows = validRows(items);
          for (const row of rows) {
            expect(typeof row.model).toBe('string');
            expect(typeof row.provider).toBe('string');
            expect(typeof row.cutoff).toBe('string');
            expect(typeof row.source).toBe('string');
            expect(isValidCutoff(row.cutoff)).toBe(true);
          }
          expect(rows).toHaveLength(items.filter(isStringRow).length);
        },
      ),
      { numRuns: 200 },
    );
  });

  /** **Validates: Requirements 4.5, 6.1** */
  it('validRows returns an empty list for any non-array value', () => {
    fc.assert(
      fc.property(
        fc.anything().filter((value) => !Array.isArray(value)),
        (value) => {
          expect(validRows(value)).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });
});
