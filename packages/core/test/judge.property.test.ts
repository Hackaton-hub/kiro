import { describe, it } from 'vitest';
import fc from 'fast-check';
import { judge } from '../src/judge.js';
import type {
  Action,
  CheckContext,
  Evidence,
  Organ,
  PackageRef,
  Signal,
  SignalId,
  Strength,
} from '../src/types.js';

const ctx: CheckContext = { now: new Date('2026-11-26T10:00:00Z'), offline: true, timeoutMs: 4000 };

// Each signal id with the organ that owns it, as fixed by the contract.
const SIGNAL_ORGANS: ReadonlyArray<readonly [SignalId, Organ]> = [
  ['registry.not_found', 'registry'],
  ['registry.version_missing', 'registry'],
  ['registry.young', 'registry'],
  ['registry.low_downloads', 'registry'],
  ['net.unreachable', 'registry'],
  ['osv.malware', 'osv'],
  ['osv.vulnerability', 'osv'],
  ['name.lookalike', 'name'],
  ['grimoire.known_ghost', 'grimoire'],
  ['ledger.absent_then_published', 'ledger'],
  ['clock.born_after_cutoff', 'clock'],
  ['medium.incoherent', 'medium'],
  ['eye.install_script', 'eye'],
  ['eye.network', 'eye'],
  ['eye.secret_access', 'eye'],
  ['eye.obfuscation', 'eye'],
  ['eye.unexpected_binary', 'eye'],
];

const arbEvidence: fc.Arbitrary<Evidence> = fc.record({
  label: fc.constantFrom('suggested alternative', 'first published', 'lookup', 'reads file'),
  value: fc.constantFrom('demo-alpha-lib', 'demo-beta-lib', 'MAL-2026-0001', '404', '2026-11-02'),
  source: fc.constantFrom('https://example.invalid/demo', 'demo/fixtures/demo', 'seance:2026-11-26'),
  observedAt: fc.constant('2026-11-26T10:00:00.000Z'),
});

const arbStrength: fc.Arbitrary<Strength> = fc.constantFrom('weak', 'strong', 'decisive');

export const arbSignal: fc.Arbitrary<Signal> = fc
  .record({
    pair: fc.constantFrom(...SIGNAL_ORGANS),
    strength: arbStrength,
    summary: fc.oneof(
      fc.constantFrom('', '   ', 'A fictional concern.', 'Another demo finding.'),
      fc.string({ maxLength: 40 }),
    ),
    evidence: fc.array(arbEvidence, { minLength: 1, maxLength: 3 }),
  })
  .map(({ pair, strength, summary, evidence }) => ({
    id: pair[0],
    organ: pair[1],
    strength,
    summary,
    evidence,
  }));

export const arbSignals: fc.Arbitrary<Signal[]> = fc.array(arbSignal, { minLength: 0, maxLength: 8 });

export const arbRef: fc.Arbitrary<PackageRef> = fc
  .record({
    ecosystem: fc.constantFrom<'npm' | 'pypi'>('npm', 'pypi'),
    name: fc.constantFrom('demo-ghost-lib', 'demo-healthy-lib', 'demo-possessed-lib', 'demo-snooper-lib'),
  })
  .map(({ ecosystem, name }) => ({
    ecosystem,
    name,
    normalizedName: name,
    source: 'cli' as const,
  }));

// ALLOW is the most favourable action, BLOCK the least.
const RANK: Record<Action, number> = { BLOCK: 0, REVIEW: 1, ALLOW: 2 };

describe('judge properties', () => {
  // Feature: s3-judge, Property 1: Monotonicity (I1)
  it('Property 1: adding a signal never makes the action more favourable', () => {
    // **Validates: Requirements 1.1, 7.1**
    fc.assert(
      fc.property(arbRef, arbSignals, arbSignal, (ref, signals, extra) => {
        const before = judge(ref, signals, ctx).action;
        const after = judge(ref, [...signals, extra], ctx).action;
        return RANK[after] <= RANK[before];
      }),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: fog', () => {
  const arbUnreachable: fc.Arbitrary<Signal> = fc
    .record({
      strength: arbStrength,
      evidence: fc.array(arbEvidence, { minLength: 1, maxLength: 3 }),
    })
    .map(({ strength, evidence }) => ({
      id: 'net.unreachable' as const,
      organ: 'registry' as const,
      strength,
      summary: 'The registry could not be reached.',
      evidence,
    }));

  // Feature: s3-judge, Property 2: Fog is never ALLOW (I2)
  it('Property 2: a list containing net.unreachable never gives ALLOW', () => {
    // **Validates: Requirements 1.1, 7.1**
    fc.assert(
      fc.property(
        arbRef,
        arbSignals,
        arbSignals,
        arbUnreachable,
        (ref, before, after, unreachable) => {
          const verdict = judge(ref, [...before, unreachable, ...after], ctx);
          return verdict.action !== 'ALLOW';
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: medium', () => {
  const arbMedium: fc.Arbitrary<Signal> = fc
    .record({
      strength: arbStrength,
      summary: fc.constantFrom('', 'The description does not match the package.'),
      evidence: fc.array(arbEvidence, { minLength: 1, maxLength: 3 }),
    })
    .map(({ strength, summary, evidence }) => ({
      id: 'medium.incoherent' as const,
      organ: 'medium' as const,
      strength,
      summary,
      evidence,
    }));

  // Feature: s3-judge, Property 3: Medium under control (I3)
  it('Property 3: medium.incoherent never creates BLOCK and never improves an action', () => {
    // **Validates: Requirements 1.1, 7.1**
    fc.assert(
      fc.property(arbRef, arbSignals, arbMedium, (ref, signals, medium) => {
        const alone = judge(ref, [medium], ctx).action;
        const base = judge(ref, signals, ctx).action;
        const withMedium = judge(ref, [...signals, medium], ctx).action;
        const neverBlockAlone = alone !== 'BLOCK';
        const notMoreFavourable = RANK[withMedium] <= RANK[base];
        const noNewBlock = base === 'BLOCK' || withMedium !== 'BLOCK';
        return neverBlockAlone && notMoreFavourable && noNewBlock;
      }),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: suggestion', () => {
  const ALTERNATIVE = 'suggested alternative';

  // Feature: s3-judge, Property 4: Honest suggestion (I4)
  it('Property 4: a suggestion differs from the package, is never on ALLOW, and prefers the name organ', () => {
    // **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 7.1**
    fc.assert(
      fc.property(arbRef, arbSignals, (ref, signals) => {
        const verdict = judge(ref, signals, ctx);
        const { suggestion } = verdict;
        if (suggestion !== undefined) {
          if (suggestion.name === ref.normalizedName) return false;
          if (verdict.action === 'ALLOW') return false;
        }
        const nameAlternative = signals.some(
          (s) =>
            s.organ === 'name' &&
            s.evidence.some((e) => e.label === ALTERNATIVE && e.value !== ref.normalizedName),
        );
        if (nameAlternative && verdict.action !== 'ALLOW') {
          return suggestion?.from === 'name';
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: reasons', () => {
  // Feature: s3-judge, Property 5: Reasons for every non-ALLOW verdict (I8)
  it('Property 5: non-ALLOW has 1 to 3 non-blank reasons, ALLOW has none, headline <= 80, policy 0.3.0', () => {
    // **Validates: Requirements 1.2, 1.3, 2.1, 2.4, 7.1**
    fc.assert(
      fc.property(arbRef, arbSignals, (ref, signals) => {
        const verdict = judge(ref, signals, ctx);
        if (verdict.action === 'ALLOW') {
          if (verdict.reasons.length !== 0) return false;
        } else {
          if (verdict.reasons.length < 1 || verdict.reasons.length > 3) return false;
          if (verdict.reasons.some((r) => r.trim().length === 0)) return false;
        }
        return verdict.headline.length <= 80 && verdict.policyVersion === '0.3.0';
      }),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: decisive', () => {
  // Feature: s3-judge, Property 6: A decisive signal never gives ALLOW
  it('Property 6: a list containing a decisive signal never gives ALLOW', () => {
    // **Validates: Requirements 1.1, 7.1**
    fc.assert(
      fc.property(
        arbRef,
        arbSignals,
        arbSignals,
        arbSignal.map((s): Signal => ({ ...s, strength: 'decisive' })),
        (ref, before, after, decisive) => {
          const verdict = judge(ref, [...before, decisive, ...after], ctx);
          return verdict.action !== 'ALLOW';
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: seams', () => {
  const ORGAN_ORDER: readonly Organ[] = [
    'registry',
    'osv',
    'name',
    'grimoire',
    'ledger',
    'clock',
    'medium',
    'eye',
  ];

  // Feature: s3-judge, Property 7: Seams match the organs that spoke
  it('Property 7: seams hold exactly one seam per organ present, in fixed organ order', () => {
    // **Validates: Requirements 4.1, 4.2, 4.3**
    fc.assert(
      fc.property(arbRef, arbSignals, (ref, signals) => {
        const verdict = judge(ref, signals, ctx);
        const present = new Set<Organ>(signals.map((s) => s.organ));
        const expected = ORGAN_ORDER.filter((o) => present.has(o));
        const actual = verdict.seams.map((s) => s.organ);
        return (
          actual.length === expected.length &&
          actual.every((organ, i) => organ === expected[i]) &&
          new Set(actual).size === actual.length
        );
      }),
      { numRuns: 200 },
    );
  });
});

describe('judge properties: totality', () => {
  // Feature: s3-judge, Property 8: The Judge is total
  it('Property 8: judge returns a Verdict and never throws, for any signal list', () => {
    // **Validates: Requirements 1.4, 1.5**
    fc.assert(
      fc.property(arbRef, arbSignals, (ref, signals) => {
        const verdict = judge(ref, signals, ctx);
        return (
          verdict !== undefined &&
          verdict !== null &&
          ['ALLOW', 'REVIEW', 'BLOCK'].includes(verdict.action) &&
          ['LIVING', 'GHOST', 'POSSESSED', 'CURSED', 'FOG'].includes(verdict.diagnosis) &&
          typeof verdict.headline === 'string' &&
          Array.isArray(verdict.reasons) &&
          Array.isArray(verdict.signals) &&
          Array.isArray(verdict.seams)
        );
      }),
      { numRuns: 200 },
    );
  });
});
