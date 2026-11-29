import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import {
  actionFor,
  checkContextArb,
  incoherentSignalArb,
  packageRefArb,
  rank,
  signalListArb,
} from './medium.i3.helpers.js';

describe('Medium judge invariant I3 (part 1)', () => {
  // Feature: s6-medium, Property 10: Adding medium.incoherent never lowers the Judge action
  // Validates: Requirements 9.1, 9.3
  it('Feature: s6-medium, Property 10: Adding medium.incoherent never lowers the Judge action (I3, part 1)', () => {
    fc.assert(
      fc.property(
        signalListArb,
        incoherentSignalArb,
        packageRefArb,
        checkContextArb,
        (list, incoherent, ref, ctx) => {
          const before = actionFor(ref, list, ctx);
          const after = actionFor(ref, [...list, incoherent], ctx);
          // REVIEW or BLOCK must never become ALLOW.
          if (before !== 'ALLOW' && after === 'ALLOW') return false;
          return rank(after) >= rank(before);
        },
      ),
      { numRuns: 200 },
    );
  });
});
