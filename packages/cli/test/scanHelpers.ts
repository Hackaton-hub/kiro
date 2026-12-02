import { CONTRACT_VERSION } from '@phantom/core';
import type { Action, CheckContext, Diagnosis, PackageRef, Verdict } from '@phantom/core';

export function verdictFor(ref: PackageRef, action: Action, diagnosis?: Diagnosis): Verdict {
  const diag: Diagnosis = diagnosis ?? (action === 'ALLOW' ? 'LIVING' : action === 'REVIEW' ? 'POSSESSED' : 'GHOST');
  return {
    contractVersion: CONTRACT_VERSION,
    package: ref,
    action,
    diagnosis: diag,
    headline: `Demo headline for ${ref.name}.`,
    reasons: action === 'ALLOW' ? [] : [`${ref.name} is a demo problem.`],
    signals:
      action === 'ALLOW'
        ? []
        : [
            {
              id: 'registry.not_found',
              organ: 'registry',
              strength: 'decisive',
              summary: 'Not found.',
              evidence: [{ label: 'status', value: '404', source: 'test', observedAt: '2026-11-30T00:00:00Z' }],
            },
          ],
    seams: [],
    policyVersion: 'test',
    checkedAt: '2026-11-30T00:00:00.000Z',
    demo: true,
  };
}

/** A fake check: the action of each package comes from the map, ALLOW by default. */
export function fakeCheck(actions: Record<string, Action> = {}) {
  const calls: PackageRef[] = [];
  const contexts: CheckContext[] = [];
  return {
    calls,
    contexts,
    check: async (ref: PackageRef, ctx: CheckContext): Promise<Verdict> => {
      calls.push(ref);
      contexts.push(ctx);
      return verdictFor(ref, actions[ref.name] ?? 'ALLOW');
    },
  };
}
