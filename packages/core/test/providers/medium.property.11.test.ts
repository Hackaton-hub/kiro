import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import {
  actionFor,
  checkContextArb,
  incoherentOnlyListArb,
  packageRefArb,
} from './medium.i3.helpers.js';

describe('Medium judge invariant I3 (part 2)', () => {
  // Feature: s6-medium, Property 11: medium.incoherent alone never gives BLOCK
  // Validates: Requirements 9.2, 9.3
  it('Feature: s6-medium, Property 11: medium.incoherent alone never gives BLOCK (I3, part 2)', () => {
    fc.assert(
      fc.property(incoherentOnlyListArb, packageRefArb, checkContextArb, (list, ref, ctx) => {
        return actionFor(ref, list, ctx) !== 'BLOCK';
      }),
      { numRuns: 200 },
    );
  });
});
