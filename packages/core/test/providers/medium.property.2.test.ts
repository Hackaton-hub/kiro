import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toSignal } from '../../src/providers/medium.js';
import type { MediumAnswer } from '../../src/providers/medium.js';
import type { Ecosystem, PackageRef } from '../../src/types.js';

const NOW = new Date('2026-11-30T10:00:00.000Z');

const refArb: fc.Arbitrary<PackageRef> = fc
  .tuple(fc.constantFrom<Ecosystem>('npm', 'pypi'), fc.stringMatching(/^[a-z][a-z0-9._-]{0,20}$/))
  .map(([ecosystem, name]) => ({ ecosystem, name, normalizedName: name, source: 'cli' as const }));

// Suggestions are absent, empty, or have visible content. Whitespace-only text is left out on purpose.
const suggestionArb = fc.oneof(
  fc.constant<string | undefined>(undefined),
  fc.constant<string | undefined>(''),
  fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
);

const incoherentAnswerArb: fc.Arbitrary<MediumAnswer> = fc
  .record({
    detectedIntent: fc.string(),
    actualFunction: fc.string({ minLength: 1 }),
    justification: fc.string({ minLength: 1 }),
    suggestion: suggestionArb,
  })
  .map(({ suggestion, ...rest }) => {
    const answer: MediumAnswer = { coherent: false, ...rest };
    if (suggestion !== undefined) answer.suggestion = suggestion;
    return answer;
  });

const sourceArb = fc.oneof(
  fc.stringMatching(/^[a-z0-9/_.-]{1,40}$/).map((p) => `fixtures/registry/${p}.json`),
  fc.stringMatching(/^[a-z0-9_.-]{1,30}$/).map((p) => `fixtures/medium/${p}.json`),
);

describe('Medium Property 2: evidence and summary reflect the answer', () => {
  // Feature: s6-medium, Property 2: Evidence and summary reflect the answer
  // **Validates: Requirements 2.3, 2.4, 2.5, 2.6**
  it('Feature: s6-medium, Property 2: evidence carries the answer and the summary names the package', () => {
    fc.assert(
      fc.property(refArb, incoherentAnswerArb, sourceArb, (ref, answer, source) => {
        const signal = toSignal(ref, answer, source, NOW);
        expect(signal).toBeDefined();
        if (signal === undefined) return;

        expect(signal.evidence.length).toBeGreaterThanOrEqual(1);

        const actual = signal.evidence.find((e) => e.value === answer.actualFunction);
        expect(actual).toBeDefined();
        expect(actual?.source).toBe(source);

        expect(signal.evidence.some((e) => e.value === answer.justification)).toBe(true);

        const hasSuggestion = signal.evidence.some((e) => e.label === 'suggested alternative');
        const expected = answer.suggestion !== undefined && answer.suggestion !== '';
        expect(hasSuggestion).toBe(expected);
        if (expected) {
          expect(signal.evidence.some((e) => e.value === answer.suggestion)).toBe(true);
        }

        for (const e of signal.evidence) {
          expect(e.source).toBe(source);
          expect(e.observedAt).toBe(NOW.toISOString());
        }

        expect(signal.summary).toContain(ref.name);
      }),
      { numRuns: 200 },
    );
  });
});
