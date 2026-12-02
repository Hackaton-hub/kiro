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
    expect(v.seams.map((s) => s.organ)).toEqual(['registry']);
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
      // Weak, so rule 9b (any decisive signal) does not apply.
      const weak: Signal = { ...signal('net.unreachable', 'Offline.', 'osv'), strength: 'weak' };
      const v = judge(ref, [weak], ctx);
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

const OBSERVED = '2026-11-26T10:00:00Z';

const mk = (
  id: SignalId,
  organ: Organ,
  strength: Signal['strength'] = 'strong',
  summary = `Summary of ${id}.`,
  evidence: Signal['evidence'] = [{ label: 'lookup', value: 'x', source: 'test', observedAt: OBSERVED }],
): Signal => ({ id, organ, strength, summary, evidence });

describe('judge rule table (policy 0.3.0)', () => {
  const cases: Array<[string, Signal[], string, string]> = [
    ['1', [mk('registry.not_found', 'registry', 'decisive')], 'BLOCK', 'GHOST'],
    ['2', [mk('osv.malware', 'osv', 'decisive')], 'BLOCK', 'CURSED'],
    ['3 secret access', [mk('eye.secret_access', 'eye')], 'BLOCK', 'POSSESSED'],
    [
      '3 script + network',
      [mk('eye.install_script', 'eye'), mk('eye.network', 'eye')],
      'BLOCK',
      'POSSESSED',
    ],
    [
      '4',
      [mk('clock.born_after_cutoff', 'clock'), mk('registry.young', 'registry', 'weak')],
      'BLOCK',
      'POSSESSED',
    ],
    ['5', [mk('net.unreachable', 'registry', 'weak')], 'REVIEW', 'FOG'],
    ['6 grimoire', [mk('grimoire.known_ghost', 'grimoire')], 'REVIEW', 'POSSESSED'],
    ['6 ledger', [mk('ledger.absent_then_published', 'ledger')], 'REVIEW', 'POSSESSED'],
    [
      '7',
      [mk('medium.incoherent', 'medium', 'weak'), mk('registry.low_downloads', 'registry', 'weak')],
      'REVIEW',
      'POSSESSED',
    ],
    ['8', [mk('osv.vulnerability', 'osv')], 'REVIEW', 'CURSED'],
    ['9 lookalike', [mk('name.lookalike', 'name')], 'REVIEW', 'POSSESSED'],
    [
      '9 two weak',
      [mk('registry.young', 'registry', 'weak'), mk('registry.low_downloads', 'registry', 'weak')],
      'REVIEW',
      'POSSESSED',
    ],
    ['9b decisive', [mk('registry.young', 'registry', 'decisive')], 'REVIEW', 'POSSESSED'],
    ['9b obfuscation', [mk('eye.obfuscation', 'eye')], 'REVIEW', 'POSSESSED'],
    ['9b unexpected binary', [mk('eye.unexpected_binary', 'eye')], 'REVIEW', 'POSSESSED'],
    ['9b version missing', [mk('registry.version_missing', 'registry')], 'REVIEW', 'POSSESSED'],
    ['10 no signals', [], 'ALLOW', 'LIVING'],
    ['10 eye.network alone', [mk('eye.network', 'eye')], 'ALLOW', 'LIVING'],
  ];

  it.each(cases)('rule %s', (_name, signals, action, diagnosis) => {
    const v = judge(ref, signals, ctx);
    expect(v.action).toBe(action);
    expect(v.diagnosis).toBe(diagnosis);
    expect(v.headline.length).toBeLessThanOrEqual(80);
    if (action === 'ALLOW') expect(v.reasons).toEqual([]);
    else expect(v.reasons.length).toBeGreaterThanOrEqual(1);
  });

  it('puts the ecosystem in the rule 1 headline', () => {
    const v = judge({ ...ref, ecosystem: 'pypi' }, [mk('registry.not_found', 'registry')], ctx);
    expect(v.headline).toBe('Ghost detected: this package does not exist on pypi.');
  });

  describe('rule 3 headline depends on the matching signals', () => {
    const SECRET = 'Possessed: this package reads your private keys or secrets.';
    const SCRIPT = 'Possessed: this package runs code the moment you install it.';
    it.each<[string, Signal[], string]>([
      ['secret access alone', [mk('eye.secret_access', 'eye')], SECRET],
      ['install script + network', [mk('eye.install_script', 'eye'), mk('eye.network', 'eye')], SCRIPT],
      [
        'all three',
        [mk('eye.install_script', 'eye'), mk('eye.network', 'eye'), mk('eye.secret_access', 'eye')],
        SECRET,
      ],
    ])('%s', (_name, signals, headline) => {
      const v = judge(ref, signals, ctx);
      expect(v.headline).toBe(headline);
      expect(v.action).toBe('BLOCK');
      expect(v.diagnosis).toBe('POSSESSED');
    });
  });

  it('does not let medium.incoherent alone create a BLOCK or an ALLOW', () => {
    const v = judge(ref, [mk('medium.incoherent', 'medium', 'weak')], ctx);
    expect(v.action).toBe('ALLOW');
  });
});

describe('judge reasons', () => {
  it('rule 2 reason lists the MAL- ids from the evidence', () => {
    const malware = mk('osv.malware', 'osv', 'decisive', 'OSV says malware.', [
      { label: 'advisory', value: 'MAL-2026-0001', source: 'osv', observedAt: OBSERVED },
      { label: 'advisory', value: 'see MAL-2026-0002 and MAL-2026-0001', source: 'osv', observedAt: OBSERVED },
    ]);
    const v = judge(ref, [malware], ctx);
    expect(v.reasons).toEqual(['Listed as malware: MAL-2026-0001, MAL-2026-0002.']);
  });

  it('rule 2 falls back to the summary when there is no MAL- id', () => {
    const v = judge(ref, [mk('osv.malware', 'osv', 'decisive', 'OSV says malware.')], ctx);
    expect(v.reasons).toEqual(['OSV says malware.']);
  });

  it('lists the deciding signal first, then decisive, strong, weak, capped at 3', () => {
    const signals = [
      mk('registry.low_downloads', 'registry', 'weak', 'Weak one.'),
      mk('name.lookalike', 'name', 'strong', 'Strong one.'),
      mk('registry.young', 'registry', 'decisive', 'Decisive one.'),
      mk('osv.vulnerability', 'osv', 'strong', 'Deciding one.'),
    ];
    const v = judge(ref, signals, ctx);
    expect(v.diagnosis).toBe('CURSED');
    expect(v.reasons).toEqual(['Deciding one.', 'Decisive one.', 'Strong one.']);
  });

  it('keeps provider order inside the same strength and removes duplicates', () => {
    const signals = [
      mk('osv.vulnerability', 'osv', 'strong', 'Deciding one.'),
      mk('registry.low_downloads', 'registry', 'weak', 'Same text.'),
      mk('eye.network', 'eye', 'weak', 'Same text.'),
      mk('registry.young', 'registry', 'weak', 'Another weak.'),
    ];
    expect(judge(ref, signals, ctx).reasons).toEqual(['Deciding one.', 'Same text.', 'Another weak.']);
  });

  it('uses a fixed sentence for a blank summary', () => {
    const v = judge(ref, [mk('registry.not_found', 'registry', 'decisive', '   ')], ctx);
    expect(v.reasons).toEqual(['A check raised a concern about this package.']);
  });
});

describe('judge suggestion', () => {
  const alt = (value: string): Signal['evidence'] => [
    { label: 'suggested alternative', value, source: 'test', observedAt: OBSERVED },
  ];
  const ghost = mk('registry.not_found', 'registry', 'decisive');

  it('prefers the name suggestion over the medium suggestion', () => {
    const medium = mk('medium.incoherent', 'medium', 'weak', 'Medium.', alt('medium-pick'));
    const name = mk('name.lookalike', 'name', 'strong', 'Name.', alt('name-pick'));
    const v = judge(ref, [ghost, medium, name], ctx);
    expect(v.suggestion).toEqual({ name: 'name-pick', reason: 'Name.', from: 'name' });
  });

  it('falls back to the medium suggestion', () => {
    const medium = mk('medium.incoherent', 'medium', 'weak', 'Medium.', alt('medium-pick'));
    const v = judge(ref, [ghost, medium], ctx);
    expect(v.suggestion).toEqual({ name: 'medium-pick', reason: 'Medium.', from: 'medium' });
  });

  it('ignores a suggestion equal to the checked name', () => {
    const name = mk('name.lookalike', 'name', 'strong', 'Name.', alt(ref.normalizedName));
    expect(judge(ref, [ghost, name], ctx).suggestion).toBeUndefined();
  });

  it('never suggests on ALLOW', () => {
    const name = mk('eye.network', 'name' as Organ, 'weak', 'Name.', alt('name-pick'));
    const v = judge(ref, [name], ctx);
    expect(v.action).toBe('ALLOW');
    expect(v.suggestion).toBeUndefined();
  });
});

describe('judge seams', () => {
  const worlds: Record<Organ, [string, string]> = {
    registry: ['AI agent commands', 'package registries'],
    osv: ['package metadata', 'vulnerability databases'],
    name: ['LLM hallucinations', 'real package names'],
    grimoire: ['LLM hallucinations', 'package registries'],
    ledger: ['past observations', "today's registry"],
    clock: ['model training cutoffs', 'package publication dates'],
    medium: ['probabilistic judgement', 'deterministic facts'],
    eye: ['static code analysis', 'package install scripts'],
  };
  const byOrgan: Array<[Organ, SignalId]> = [
    ['registry', 'registry.young'],
    ['osv', 'osv.vulnerability'],
    ['name', 'name.lookalike'],
    ['grimoire', 'grimoire.known_ghost'],
    ['ledger', 'ledger.absent_then_published'],
    ['clock', 'clock.born_after_cutoff'],
    ['medium', 'medium.incoherent'],
    ['eye', 'eye.network'],
  ];

  it('maps each organ to its worlds, in provider order', () => {
    const signals = [...byOrgan].reverse().map(([organ, id]) => mk(id, organ));
    const v = judge(ref, signals, ctx);
    expect(v.seams).toEqual(byOrgan.map(([organ]) => ({ organ, worlds: worlds[organ] })));
  });

  it('emits one seam per organ even with several signals', () => {
    const signals = [mk('registry.young', 'registry'), mk('registry.low_downloads', 'registry')];
    expect(judge(ref, signals, ctx).seams).toEqual([{ organ: 'registry', worlds: worlds.registry }]);
  });

  it('has no seams without signals', () => {
    expect(judge(ref, [], ctx).seams).toEqual([]);
  });
});
