import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import { parseMediumAnswer } from '../../src/providers/medium.js';
import type { MediumAnswer } from '../../src/providers/medium.js';

const answerArb: fc.Arbitrary<MediumAnswer> = fc.record(
  {
    coherent: fc.boolean(),
    detectedIntent: fc.string(),
    actualFunction: fc.string(),
    suggestion: fc.string(),
    justification: fc.string(),
  },
  { requiredKeys: ['coherent', 'detectedIntent', 'actualFunction', 'justification'] },
);

describe('Medium parseMediumAnswer', () => {
  // Feature: s6-medium, Property 3: Answer round trip
  // Validates: Requirements 4.1, 6.4
  it('Feature: s6-medium, Property 3: Answer round trip', () => {
    fc.assert(
      fc.property(answerArb, (answer) => {
        const parsed = parseMediumAnswer(JSON.stringify(answer));
        if (parsed === undefined) return false;
        // toEqual-style deep comparison, including absence of `suggestion`.
        return JSON.stringify(parsed, Object.keys(parsed).sort()) ===
          JSON.stringify(answer, Object.keys(answer).sort()) &&
          Object.keys(parsed).length === Object.keys(answer).length;
      }),
      { numRuns: 100 },
    );
  });
});
