import type { CheckContext, PackageRef, Verdict } from '@phantom/core';

export interface FakeCheck {
  calls: PackageRef[];
  contexts: CheckContext[];
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
}

export function makeVerdict(ref: PackageRef, overrides: Partial<Verdict> = {}): Verdict {
  return {
    contractVersion: '1.0.0',
    package: ref,
    action: 'BLOCK',
    diagnosis: 'GHOST',
    headline: `Ghost detected: ${ref.name} does not exist.`,
    reasons: ['Not found on the registry.'],
    signals: [
      {
        id: 'registry.not_found',
        organ: 'registry',
        strength: 'decisive',
        summary: 'The registry returned 404.',
        evidence: [
          { label: 'status', value: '404', source: 'https://registry.npmjs.org/x', observedAt: '2026-11-30T00:00:00Z' },
        ],
      },
    ],
    seams: [{ organ: 'registry', worlds: ['LLM hallucinations', 'package registries'] }],
    policyVersion: 'test',
    checkedAt: '2026-11-30T00:00:00Z',
    demo: true,
    ...overrides,
  };
}

export function fakeCheck(
  make: (ref: PackageRef) => Verdict = (ref) => makeVerdict(ref),
): FakeCheck {
  const calls: PackageRef[] = [];
  const contexts: CheckContext[] = [];
  return {
    calls,
    contexts,
    check: async (ref, ctx) => {
      calls.push(ref);
      contexts.push(ctx);
      return make(ref);
    },
  };
}

export const TEST_CTX: CheckContext = { now: new Date('2026-11-30T00:00:00Z'), offline: true, timeoutMs: 4000 };
