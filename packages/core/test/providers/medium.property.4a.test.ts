import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseMediumAnswer } from '../../src/providers/medium.js';

// Feature: s6-medium, Property 4: Invalid answers never produce a signal (parser part)

const RUNS = { numRuns: 100 };

const requiredFields = ['coherent', 'detectedIntent', 'actualFunction', 'justification'] as const;
type RequiredField = (typeof requiredFields)[number];

const validAnswerArb = fc.record(
  {
    coherent: fc.boolean(),
    detectedIntent: fc.string(),
    actualFunction: fc.string(),
    justification: fc.string(),
    suggestion: fc.string(),
  },
  { requiredKeys: ['coherent', 'detectedIntent', 'actualFunction', 'justification'] },
);

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

// Values that are never a boolean / never a string, so they are wrong for any field.
const nonBooleanArb = fc.oneof(
  fc.string(),
  fc.integer(),
  fc.constant(null),
  fc.constantFrom('true', 'false', 'yes', 1, 0),
  fc.array(fc.boolean(), { maxLength: 2 }),
  fc.constant({}),
);
const nonStringArb = fc.oneof(
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.string(), { maxLength: 2 }),
  fc.constant({}),
);

describe('Feature: s6-medium, Property 4: Invalid answers never produce a signal (parser)', () => {
  it('returns undefined for text that is not valid JSON', () => {
    fc.assert(
      fc.property(
        fc.string().filter((t) => !t.includes('```') && !isJson(t)),
        (text) => {
          expect(parseMediumAnswer(text)).toBeUndefined();
        },
      ),
      RUNS,
    );
  });

  it('returns undefined for valid JSON that is not a plain object', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.integer(), fc.string(), fc.boolean(), fc.constant(null), fc.array(fc.jsonValue(), { maxLength: 3 })),
        (value) => {
          expect(parseMediumAnswer(JSON.stringify(value))).toBeUndefined();
        },
      ),
      RUNS,
    );
  });

  it('returns undefined when a required field is missing', () => {
    fc.assert(
      fc.property(validAnswerArb, fc.constantFrom<RequiredField>(...requiredFields), (answer, field) => {
        const { [field]: _removed, ...rest } = answer;
        expect(parseMediumAnswer(JSON.stringify(rest))).toBeUndefined();
      }),
      RUNS,
    );
  });

  it('returns undefined when a required field has the wrong type', () => {
    fc.assert(
      fc.property(
        validAnswerArb,
        fc.constantFrom<RequiredField>(...requiredFields),
        nonBooleanArb,
        nonStringArb,
        (answer, field, badForCoherent, badForString) => {
          const bad = field === 'coherent' ? badForCoherent : badForString;
          const mutated = { ...answer, [field]: bad };
          expect(parseMediumAnswer(JSON.stringify(mutated))).toBeUndefined();
        },
      ),
      RUNS,
    );
  });

  it('returns undefined when coherent is not a boolean', () => {
    fc.assert(
      fc.property(validAnswerArb, nonBooleanArb, (answer, bad) => {
        expect(parseMediumAnswer(JSON.stringify({ ...answer, coherent: bad }))).toBeUndefined();
      }),
      RUNS,
    );
  });

  it('returns undefined when suggestion is present with a non-string value', () => {
    fc.assert(
      fc.property(validAnswerArb, nonStringArb, (answer, bad) => {
        expect(parseMediumAnswer(JSON.stringify({ ...answer, suggestion: bad }))).toBeUndefined();
      }),
      RUNS,
    );
  });
});
