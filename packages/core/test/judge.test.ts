import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { judge, POLICY_VERSION } from '../src/judge.js';
import { CONTRACT_VERSION } from '../src/types.js';
import type { CheckContext, Organ, PackageRef, Signal, SignalId } from '../src/types.js';

const ref: PackageRef = { ecosystem: 'npm', name: 'demo-ghost-lib', normalizedName: 'demo-ghost-lib', source: 'cli' };
const ctx: CheckContext = { now: new Date('2026-11-26T10:00:00Z'), offline: true, timeoutMs: 4000 };

const signal = (id: SignalId, summary = 'Some summary.', organ: Organ = 'registry'): Signal => ({
  id,
  organ,
  strength: 'decisive',
  summary,
  evidence: [{ label: 'lookup', value: '404', source: 'registry', observedAt: '2026-11-26T10:00:00Z' }],
});

describe('judge', () => {
  it('blocks a ghost when registry.not_found is present', () => {
    const v = judge(ref, [signal('registry.not_found', 'Not found on npm.')], ctx);
    expect(v.action).toBe('BLOCK');
    expect(v.diagnosis).toBe('GHOST');
    expect(v.reasons).toEqual(['Not found on npm.']);
    expect(v.contractVersion).toBe(CONTRACT_VERSION);
    expect(v.policyVersion).toBe(POLICY_VERSION);
    expect(v.seams).toEqual([]);
    expect(v.demo).toBe(true);
    expect(v.headline.length).toBeLessThanOrEqual(80);
  });

  it('allows a package with no registry.not_found signal', () => {
    const v = judge(ref, [], { ...ctx, offline: false });
    expect(v.action).toBe('ALLOW');
    expect(v.diagnosis).toBe('LIVING');
    expect(v.demo).toBe(false);
    expect(v.headline.length).toBeLessThanOrEqual(80);
  });

  describe('rule 5: registry unreachable', () => {
    it('gives REVIEW + FOG with a short headline and a reason', () => {
      const v = judge(ref, [signal('net.unreachable')], ctx);
      expect(v.action).toBe('REVIEW');
      expect(v.diagnosis).toBe('FOG');
      expect(v.headline.length).toBeLessThanOrEqual(80);
      expect(v.reasons.length).toBeGreaterThanOrEqual(1);
      expect(v.reasons.every((r) => r.trim().length > 0)).toBe(true);
    });

    it('still blocks a ghost when registry.not_found is also present', () => {
      const v = judge(ref, [signal('net.unreachable'), signal('registry.not_found', 'Not found on npm.')], ctx);
      expect(v.action).toBe('BLOCK');
      expect(v.diagnosis).toBe('GHOST');
    });

    it('ignores net.unreachable from a non-registry organ', () => {
      const v = judge(ref, [signal('net.unreachable', 'Offline.', 'osv')], ctx);
      expect(v.action).toBe('ALLOW');
      expect(v.diagnosis).toBe('LIVING');
    });
  });

  it('gives every non-ALLOW verdict at least one reason', () => {
    const ids: SignalId[] = ['registry.not_found', 'registry.young', 'osv.malware', 'net.unreachable'];
    const signalArb = fc
      .record({ id: fc.constantFrom(...ids), summary: fc.string() })
      .map(({ id, summary }) => signal(id, summary));
    fc.assert(
      fc.property(fc.array(signalArb), fc.boolean(), (signals, offline) => {
        const v = judge(ref, signals, { ...ctx, offline });
        if (v.action !== 'ALLOW') {
          expect(v.reasons.length).toBeGreaterThanOrEqual(1);
          expect(v.reasons.every((r) => r.trim().length > 0)).toBe(true);
        }
        expect(v.headline.length).toBeLessThanOrEqual(80);
      }),
    );
  });
});
