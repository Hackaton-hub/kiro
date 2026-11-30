// Shared fast-check arbitraries for contract-conforming Verdicts.
// Helper only: no tests here, no DOM needed.
import fc from "fast-check";
import type {
  Action,
  Diagnosis,
  Evidence,
  Organ,
  PackageRef,
  Seam,
  Signal,
  SignalId,
  Strength,
  Suggestion,
  Verdict,
} from "@phantom/core";

// The compiler fails here if the contract adds or removes a SignalId.
const ORGAN_BY_SIGNAL: Record<SignalId, Organ> = {
  "registry.not_found": "registry",
  "registry.version_missing": "registry",
  "registry.young": "registry",
  "registry.low_downloads": "registry",
  "net.unreachable": "registry",
  "osv.malware": "osv",
  "osv.vulnerability": "osv",
  "name.lookalike": "name",
  "grimoire.known_ghost": "grimoire",
  "ledger.absent_then_published": "ledger",
  "clock.born_after_cutoff": "clock",
  "medium.incoherent": "medium",
  "eye.install_script": "eye",
  "eye.network": "eye",
  "eye.secret_access": "eye",
  "eye.obfuscation": "eye",
  "eye.unexpected_binary": "eye",
};

/** Every SignalId of the contract. */
export const SIGNAL_IDS: readonly SignalId[] = Object.keys(ORGAN_BY_SIGNAL) as SignalId[];

/** Organ that owns a signal id. */
export function organOf(id: SignalId): Organ {
  return ORGAN_BY_SIGNAL[id];
}

const MARKUP_STRINGS = [
  "<img src=x onerror=alert(1)>",
  "</svg><style>*{display:none}</style>",
  "<script>alert(1)</script>",
  "\"><svg onload=alert(1)>",
  "&lt;b&gt;&amp;",
  "javascript:alert(1)",
  "</text><rect/>",
];

/** Plain, markup-like, empty, long and unicode strings. */
export const textArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.string({ maxLength: 40 }) },
  { weight: 2, arbitrary: fc.constantFrom(...MARKUP_STRINGS) },
  { weight: 1, arbitrary: fc.string({ minLength: 200, maxLength: 600 }) },
  { weight: 1, arbitrary: fc.stringOf(fc.constantFrom("a", "b", " "), { minLength: 150, maxLength: 400 }) },
  { weight: 1, arbitrary: fc.fullUnicodeString({ maxLength: 40 }) },
);

const isoArb: fc.Arbitrary<string> = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) })
  .map((ms) => new Date(ms).toISOString());

export const evidenceArb: fc.Arbitrary<Evidence> = fc.record({
  label: textArb,
  value: textArb,
  source: textArb,
  observedAt: isoArb,
});

const strengthArb: fc.Arbitrary<Strength> = fc.constantFrom<Strength>("weak", "strong", "decisive");

export const signalIdArb: fc.Arbitrary<SignalId> = fc.constantFrom(...SIGNAL_IDS);

export const signalArb: fc.Arbitrary<Signal> = signalIdArb.chain((id) =>
  fc.record({
    id: fc.constant(id),
    organ: fc.constant(organOf(id)),
    strength: strengthArb,
    summary: textArb,
    evidence: fc.array(evidenceArb, { minLength: 1, maxLength: 3 }),
  }),
);

const organArb: fc.Arbitrary<Organ> = fc.constantFrom<Organ>(
  "registry", "osv", "name", "grimoire", "ledger", "clock", "medium", "eye",
);

const seamArb: fc.Arbitrary<Seam> = fc.record({
  organ: organArb,
  worlds: fc.tuple(textArb, textArb),
});

const packageArb: fc.Arbitrary<PackageRef> = fc.record(
  {
    ecosystem: fc.constantFrom<"npm" | "pypi">("npm", "pypi"),
    name: textArb,
    normalizedName: textArb,
    version: textArb,
    source: fc.constantFrom<PackageRef["source"]>("hook", "manifest", "mcp", "cli", "web"),
    rawCommand: textArb,
    intent: textArb,
  },
  { requiredKeys: ["ecosystem", "name", "normalizedName", "source"] },
);

const suggestionArb: fc.Arbitrary<Suggestion> = fc.record({
  name: textArb,
  reason: textArb,
  from: fc.constantFrom<Suggestion["from"]>("name", "grimoire", "medium"),
});

const diagnosisArb: fc.Arbitrary<Diagnosis> = fc.constantFrom<Diagnosis>(
  "LIVING", "GHOST", "POSSESSED", "CURSED", "FOG",
);

const headlineArb: fc.Arbitrary<string> = textArb.map((s) => s.slice(0, 80));

const reasonsArb = (action: Action): fc.Arbitrary<string[]> =>
  fc.array(textArb, { minLength: action === "ALLOW" ? 0 : 1, maxLength: 3 });

/** A Verdict that follows the contract. Signals may repeat ids. */
export const verdictArb: fc.Arbitrary<Verdict> = fc
  .constantFrom<Action>("ALLOW", "REVIEW", "BLOCK")
  .chain((action) =>
    fc.record(
      {
        contractVersion: fc.constant("1.0.0"),
        package: packageArb,
        action: fc.constant(action),
        diagnosis: diagnosisArb,
        headline: headlineArb,
        reasons: reasonsArb(action),
        suggestion: suggestionArb,
        signals: fc.array(signalArb, { maxLength: 8 }),
        seams: fc.array(seamArb, { maxLength: 4 }),
        policyVersion: textArb,
        checkedAt: isoArb,
        demo: fc.boolean(),
      },
      {
        requiredKeys: [
          "contractVersion", "package", "action", "diagnosis", "headline", "reasons",
          "signals", "seams", "policyVersion", "checkedAt", "demo",
        ],
      },
    ),
  );
