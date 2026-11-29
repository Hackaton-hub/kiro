import { describe, it } from 'vitest';
import * as fc from 'fast-check';
import { selectRow, type CutoffRow } from '../../src/providers/clock.js';

const cutoffArb = fc
  .tuple(fc.integer({ min: 2000, max: 2099 }), fc.integer({ min: 1, max: 12 }))
  .map(([year, month]) => `${year}-${String(month).padStart(2, '0')}`);

const rowArb: fc.Arbitrary<CutoffRow> = fc.record({
  model: fc.string({ minLength: 1, maxLength: 12 }),
  provider: fc.string({ maxLength: 12 }),
  cutoff: cutoffArb,
  source: fc.constant('https://example.invalid/model-card'),
});

const rowsArb = fc.array(rowArb, { minLength: 1, maxLength: 8 });
const modelArb = fc.option(fc.string({ maxLength: 12 }), { nil: undefined });

describe('Clock row selection', () => {
  // Feature: s5-clock, Property 3: Row selection
  // **Validates: Requirements 3.1, 3.2, 3.3**
  it('Property 3: Row selection', () => {
    fc.assert(
      fc.property(rowsArb, modelArb, (rows, model) => {
        const selected = selectRow(rows, model);

        if (!rows.includes(selected)) return false;

        const exact = model === undefined ? undefined : rows.find((r) => r.model === model);
        if (exact !== undefined) return selected === exact;

        return rows.every((r) => selected.cutoff >= r.cutoff);
      }),
      { numRuns: 200 },
    );
  });

  it('Property 3: Row selection, exact match wins over a more recent cutoff', () => {
    fc.assert(
      fc.property(rowsArb, fc.nat(), (rows, index) => {
        const target = rows[index % rows.length] as CutoffRow;
        const selected = selectRow(rows, target.model);
        return selected.model === target.model && rows.includes(selected);
      }),
      { numRuns: 200 },
    );
  });
});
