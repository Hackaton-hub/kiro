import * as fc from 'fast-check';
import { judge } from '../../src/judge.js';
import type {
  Action,
  CheckContext,
  Ecosystem,
  Evidence,
  Organ,
  PackageRef,
  Signal,
  SignalId,
  Source,
  Strength,
} from '../../src/types.js';

// Test helpers for Judge invariant I3. They hold no verdict logic: the action
// always comes from `judge`, and the only thing computed here is the rank used
// to compare two actions.

export const ALL_SIGNAL_IDS: readonly SignalId[] = [
  'registry.not_found',
  'registry.version_missing',
  'registry.young',
  'registry.low_downloads',
  'net.unreachable',
  'osv.malware',
  'osv.vulnerability',
  'name.lookalike',
  'grimoire.known_ghost',
  'ledger.absent_then_published',
  'clock.born_after_cutoff',
  'medium.incoherent',
  'eye.install_script',
  'eye.network',
  'eye.secret_access',
  'eye.obfuscation',
  'eye.unexpected_binary',
];

// `net.unreachable` is the one id that does not start with its organ's name:
// the contract assigns it to the registry provider.
export function organOf(id: SignalId): Organ {
  if (id === 'net.unreachable') return 'registry';
  return id.split('.')[0] as Organ;
}

const ACTION_RANK: Record<Action, number> = { ALLOW: 0, REVIEW: 1, BLOCK: 2 };

export function rank(action: Action): number {
  return ACTION_RANK[action];
}

const STRENGTHS: readonly Strength[] = ['weak', 'strong', 'decisive'];

export const strengthArb: fc.Arbitrary<Strength> = fc.constantFrom(...STRENGTHS);

export const evidenceArb: fc.Arbitrary<Evidence> = fc.record({
  label: fc.string({ maxLength: 20 }),
  value: fc.string({ maxLength: 40 }),
  source: fc.string({ maxLength: 40 }),
  observedAt: fc
    .date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2030-01-01T00:00:00Z'), noInvalidDate: true })
    .map((d) => d.toISOString()),
});

function signalArbFor(id: SignalId): fc.Arbitrary<Signal> {
  return fc.record({
    id: fc.constant(id),
    organ: fc.constant(organOf(id)),
    strength: strengthArb,
    summary: fc.string({ maxLength: 60 }),
    evidence: fc.array(evidenceArb, { minLength: 1, maxLength: 3 }),
  });
}

export const signalArb: fc.Arbitrary<Signal> = fc
  .constantFrom(...ALL_SIGNAL_IDS)
  .chain((id) => signalArbFor(id));

export const signalListArb: fc.Arbitrary<Signal[]> = fc.array(signalArb, { maxLength: 8 });

export const incoherentSignalArb: fc.Arbitrary<Signal> = signalArbFor('medium.incoherent');

export const incoherentOnlyListArb: fc.Arbitrary<Signal[]> = fc.array(incoherentSignalArb, {
  minLength: 1,
  maxLength: 4,
});

export const packageRefArb: fc.Arbitrary<PackageRef> = fc.record(
  {
    ecosystem: fc.constantFrom<Ecosystem[]>('npm', 'pypi'),
    name: fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
    normalizedName: fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
    version: fc.stringMatching(/^[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{1,2}$/),
    source: fc.constantFrom<Source[]>('hook', 'manifest', 'mcp', 'cli', 'web'),
    rawCommand: fc.string({ maxLength: 40 }),
    intent: fc.string({ maxLength: 40 }),
  },
  { requiredKeys: ['ecosystem', 'name', 'normalizedName', 'source'] },
);

export const checkContextArb: fc.Arbitrary<CheckContext> = fc.record({
  now: fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2030-01-01T00:00:00Z'), noInvalidDate: true }),
  offline: fc.boolean(),
  timeoutMs: fc.constant(4000),
});

export function actionFor(ref: PackageRef, signals: Signal[], ctx: CheckContext): Action {
  return judge(ref, signals, ctx).action;
}

export function actionRankFor(ref: PackageRef, signals: Signal[], ctx: CheckContext): number {
  return rank(actionFor(ref, signals, ctx));
}
