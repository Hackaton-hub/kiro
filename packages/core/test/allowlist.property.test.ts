import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ALLOWLIST_NEVER_OVERRIDES, applyAllowlist, judge, parseAllowlist } from '../src/index.js';
import type { AllowlistEntry } from '../src/index.js';
import type { CheckContext, Organ, PackageRef, Signal, SignalId } from '../src/types.js';

const ctx: CheckContext = { now: new Date('2026-11-30T00:00:00Z'), offline: true, timeoutMs: 50 };

const ORGANS: ReadonlyArray<readonly [SignalId, Organ]> = [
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

const arbSignal: fc.Arbitrary<Signal> = fc
  .record({
    pair: fc.constantFrom(...ORGANS),
    strength: fc.constantFrom<Signal['strength'][]>('weak', 'strong', 'decisive'),
  })
  .map(({ pair, strength }) => ({
    id: pair[0],
    organ: pair[1],
    strength,
    summary: `demo ${pair[0]}`,
    evidence: [{ label: 'demo', value: pair[0], source: 'test', observedAt: '2026-11-30T00:00:00.000Z' }],
  }));

const arbName = fc.constantFrom('demo-alpha-lib', 'Demo_Beta_Lib', 'demo.delta.lib');
const arbEcosystem = fc.constantFrom('npm' as const, 'pypi' as const);
const arbRef: fc.Arbitrary<PackageRef> = fc.record({
  ecosystem: arbEcosystem,
  name: arbName,
  normalizedName: arbName,
  source: fc.constant('cli' as const),
});

// An entry for the very package under test, so the list always matches it.
const arbReason = fc.string({ minLength: 1, maxLength: 300 }).filter((s) => s.trim() !== '');

describe('allowlist properties', () => {
  it('never turns osv.malware, registry.not_found or net.unreachable into ALLOW', () => {
    fc.assert(
      fc.property(
        arbRef,
        fc.array(arbSignal, { maxLength: 6 }),
        fc.constantFrom(...ALLOWLIST_NEVER_OVERRIDES),
        arbReason,
        (ref, others, forbidden, reason) => {
          const pair = ORGANS.find(([id]) => id === forbidden) as readonly [SignalId, Organ];
          const forbiddenSignal: Signal = {
            id: pair[0],
            organ: pair[1],
            strength: 'decisive',
            summary: 'demo',
            evidence: [{ label: 'demo', value: 'x', source: 'test', observedAt: '2026-11-30T00:00:00.000Z' }],
          };
          const verdict = judge(ref, [...others, forbiddenSignal], ctx);
          const list: AllowlistEntry[] = [{ ecosystem: ref.ecosystem, name: ref.name, reason }];
          const out = applyAllowlist(verdict, list);
          expect(out.action).not.toBe('ALLOW');
          expect(out).toBe(verdict);
        },
      ),
    );
  });

  it('a listed package without those signals is always ALLOW, with a clean headline', () => {
    const safe = arbSignal.filter((s) => !ALLOWLIST_NEVER_OVERRIDES.includes(s.id));
    fc.assert(
      fc.property(arbRef, fc.array(safe, { maxLength: 6 }), arbReason, (ref, signals, reason) => {
        const verdict = judge(ref, signals, ctx);
        const out = applyAllowlist(verdict, [{ ecosystem: ref.ecosystem, name: ref.name, reason }]);
        expect(out.action).toBe('ALLOW');
        expect(out.headline.length).toBeLessThanOrEqual(80);
        if (verdict.action !== 'ALLOW') expect(out.reasons[0]).toMatch(/^allowlisted: /);
      }),
    );
  });

  it('an empty list or a list for another package changes nothing', () => {
    fc.assert(
      fc.property(arbRef, fc.array(arbSignal, { maxLength: 6 }), (ref, signals) => {
        const verdict = judge(ref, signals, ctx);
        expect(applyAllowlist(verdict, [])).toBe(verdict);
        expect(applyAllowlist(verdict, [{ ecosystem: ref.ecosystem, name: 'demo-other-lib', reason: 'x' }])).toBe(verdict);
      }),
    );
  });

  it('parseAllowlist never throws and only returns valid entries', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.constant('[1,{"ecosystem":"npm"}]')), (text) => {
        const list = parseAllowlist(text);
        for (const e of list) {
          expect(['npm', 'pypi']).toContain(e.ecosystem);
          expect(e.name).not.toBe('');
          expect(e.reason).not.toBe('');
        }
      }),
    );
  });
});
