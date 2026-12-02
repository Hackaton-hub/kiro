import { CONTRACT_VERSION } from './types.js';
import type {
  Action,
  CheckContext,
  Diagnosis,
  Organ,
  PackageRef,
  Seam,
  Signal,
  SignalId,
  Strength,
  Suggestion,
  Verdict,
} from './types.js';

export const POLICY_VERSION = '0.3.0';

// Source of truth for the rules below: docs/judge-rules.md.
interface Rule {
  id: string;
  action: Action;
  diagnosis: Diagnosis;
  headline: string; // may contain {ecosystem}
  // Overrides `headline` when one rule covers cases that need different wording.
  headlineFor?(deciding: Signal[]): string | undefined;
  // Returns the signals that made the rule match, or undefined when it does not.
  match(signals: Signal[]): Signal[] | undefined;
}

const withId = (signals: Signal[], ...ids: SignalId[]): Signal[] =>
  signals.filter((s) => ids.includes(s.id));

const found = (list: Signal[]): Signal[] | undefined => (list.length > 0 ? list : undefined);

export const RULES: readonly Rule[] = [
  {
    id: '1',
    action: 'BLOCK',
    diagnosis: 'GHOST',
    headline: 'Ghost detected: this package does not exist on {ecosystem}.',
    match: (s) => found(withId(s, 'registry.not_found')),
  },
  {
    id: '2',
    action: 'BLOCK',
    diagnosis: 'CURSED',
    headline: 'Cursed: this package version is known malware.',
    match: (s) => found(withId(s, 'osv.malware')),
  },
  {
    id: '3',
    action: 'BLOCK',
    diagnosis: 'POSSESSED',
    headline: 'Possessed: this package runs code the moment you install it.',
    headlineFor: (deciding) =>
      deciding.some((x) => x.id === 'eye.secret_access')
        ? 'Possessed: this package reads your private keys or secrets.'
        : undefined,
    match: (s) => {
      const secret = withId(s, 'eye.secret_access');
      if (secret.length > 0) return secret;
      const script = withId(s, 'eye.install_script');
      const network = withId(s, 'eye.network');
      return script.length > 0 && network.length > 0 ? [...script, ...network] : undefined;
    },
  },
  {
    id: '4',
    action: 'BLOCK',
    diagnosis: 'POSSESSED',
    headline: 'Possessed: this name was taken after AI models learned it.',
    match: (s) => {
      const clock = withId(s, 'clock.born_after_cutoff');
      const other = withId(
        s,
        'registry.young',
        'grimoire.known_ghost',
        'ledger.absent_then_published',
      );
      return clock.length > 0 && other.length > 0 ? [...clock, ...other] : undefined;
    },
  },
  {
    id: '5',
    action: 'REVIEW',
    diagnosis: 'FOG',
    headline: 'Could not verify this package: the registry is unreachable.',
    match: (s) =>
      found(s.filter((x) => x.id === 'net.unreachable' && x.organ === 'registry')),
  },
  {
    id: '6',
    action: 'REVIEW',
    diagnosis: 'POSSESSED',
    headline: 'Suspicious: AI models invent this name. Check it first.',
    match: (s) => found(withId(s, 'grimoire.known_ghost', 'ledger.absent_then_published')),
  },
  {
    id: '7',
    action: 'REVIEW',
    diagnosis: 'POSSESSED',
    headline: 'Suspicious: this package does not do what was asked.',
    match: (s) => {
      const medium = withId(s, 'medium.incoherent');
      const others = s.filter((x) => x.id !== 'medium.incoherent');
      return medium.length > 0 && others.length > 0 ? [...medium, ...others] : undefined;
    },
  },
  {
    id: '8',
    action: 'REVIEW',
    diagnosis: 'CURSED',
    headline: 'Cursed: this package version has known vulnerabilities.',
    match: (s) => found(withId(s, 'osv.vulnerability')),
  },
  {
    id: '9',
    action: 'REVIEW',
    diagnosis: 'POSSESSED',
    headline: 'Suspicious: check this package before installing it.',
    match: (s) => {
      const lookalike = withId(s, 'name.lookalike');
      if (lookalike.length > 0) return lookalike;
      const weak = s.filter((x) => x.strength === 'weak');
      return weak.length >= 2 ? weak : undefined;
    },
  },
  {
    // Addition to the contract. eye.network alone is deliberately absent.
    id: '9b',
    action: 'REVIEW',
    diagnosis: 'POSSESSED',
    headline: 'Suspicious: check this package before installing it.',
    match: (s) =>
      found(
        s.filter(
          (x) =>
            x.strength === 'decisive' ||
            x.id === 'eye.obfuscation' ||
            x.id === 'eye.unexpected_binary' ||
            x.id === 'registry.version_missing',
        ),
      ),
  },
  {
    id: '10',
    action: 'ALLOW',
    diagnosis: 'LIVING',
    headline: 'No problem found: safe to install.',
    match: () => [],
  },
];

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

const SEAM_WORLDS: Record<Organ, [string, string]> = {
  registry: ['AI agent commands', 'package registries'],
  osv: ['package metadata', 'vulnerability databases'],
  name: ['LLM hallucinations', 'real package names'],
  grimoire: ['LLM hallucinations', 'package registries'],
  ledger: ['past observations', "today's registry"],
  clock: ['model training cutoffs', 'package publication dates'],
  medium: ['probabilistic judgement', 'deterministic facts'],
  eye: ['static code analysis', 'package install scripts'],
};

const STRENGTH_RANK: Record<Strength, number> = { decisive: 0, strong: 1, weak: 2 };
const BLANK_SUMMARY = 'A check raised a concern about this package.';
const MAX_REASONS = 3;
const SUGGESTION_LABEL = 'suggested alternative';

function summaryOf(signal: Signal): string {
  const text = typeof signal.summary === 'string' ? signal.summary.trim() : '';
  return text || BLANK_SUMMARY;
}

function malwareReason(signals: Signal[]): string | undefined {
  const ids: string[] = [];
  for (const s of withId(signals, 'osv.malware')) {
    for (const e of s.evidence ?? []) {
      for (const m of String(e.value).match(/MAL-[A-Za-z0-9-]+/g) ?? []) {
        if (!ids.includes(m)) ids.push(m);
      }
    }
  }
  return ids.length > 0 ? `Listed as malware: ${ids.join(', ')}.` : undefined;
}

export function reasons(
  action: Action,
  ruleId: string,
  deciding: Signal[],
  signals: Signal[],
): string[] {
  if (action === 'ALLOW') return [];
  const rest = signals
    .filter((s) => !deciding.includes(s))
    .sort((a, b) => STRENGTH_RANK[a.strength] - STRENGTH_RANK[b.strength]); // stable sort
  const texts: string[] = [];
  if (ruleId === '2') {
    const ids = malwareReason(deciding);
    if (ids) texts.push(ids);
  }
  const malwareDone = texts.length > 0;
  for (const s of [...deciding, ...rest]) {
    if (malwareDone && s.id === 'osv.malware') continue;
    texts.push(summaryOf(s));
  }
  return [...new Set(texts)].slice(0, MAX_REASONS);
}

export function suggestion(
  action: Action,
  ref: PackageRef,
  signals: Signal[],
): Suggestion | undefined {
  if (action === 'ALLOW') return undefined;
  for (const from of ['name', 'medium'] as const) {
    for (const s of signals) {
      if (s.organ !== from) continue;
      for (const e of s.evidence ?? []) {
        const value = typeof e.value === 'string' ? e.value.trim() : '';
        if (e.label === SUGGESTION_LABEL && value && value !== ref.normalizedName) {
          return { name: value, reason: summaryOf(s), from };
        }
      }
    }
  }
  return undefined;
}

export function seams(signals: Signal[]): Seam[] {
  return ORGAN_ORDER.filter((organ) => signals.some((s) => s.organ === organ)).map((organ) => ({
    organ,
    worlds: SEAM_WORLDS[organ],
  }));
}

function failSafeVerdict(ref: PackageRef, signals: Signal[], ctx: CheckContext): Verdict {
  let checkedAt: string;
  try {
    checkedAt = ctx.now.toISOString();
  } catch {
    checkedAt = new Date().toISOString();
  }
  return {
    contractVersion: CONTRACT_VERSION,
    package: ref,
    action: 'REVIEW',
    diagnosis: 'FOG',
    headline: 'Could not verify this package: the check failed.',
    reasons: ['We could not finish the checks, so this package is unverified.'],
    signals: Array.isArray(signals) ? signals : [],
    seams: [],
    policyVersion: POLICY_VERSION,
    checkedAt,
    demo: Boolean(ctx?.offline),
  };
}

export function judge(ref: PackageRef, signals: Signal[], ctx: CheckContext): Verdict {
  try {
    for (const rule of RULES) {
      const deciding = rule.match(signals);
      if (!deciding) continue;
      return {
        contractVersion: CONTRACT_VERSION,
        package: ref,
        action: rule.action,
        diagnosis: rule.diagnosis,
        headline: (rule.headlineFor?.(deciding) ?? rule.headline).replace('{ecosystem}', ref.ecosystem),
        reasons: reasons(rule.action, rule.id, deciding, signals),
        suggestion: suggestion(rule.action, ref, signals),
        signals,
        seams: seams(signals),
        policyVersion: POLICY_VERSION,
        checkedAt: ctx.now.toISOString(),
        demo: ctx.offline,
      };
    }
    return failSafeVerdict(ref, signals, ctx); // unreachable: rule 10 always matches
  } catch {
    return failSafeVerdict(ref, signals, ctx);
  }
}
