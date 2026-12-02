# Design Document

## Overview

S3 replaces the placeholder Judge (policy 0.2.0, rules 1, 5, 10 only) with the full policy 0.3.0, and replaces the empty `nameProvider` with a real offline lookalike check. The rules, headlines, reasons, suggestion and seam tables live in `docs/judge-rules.md`, the single source. This design does not copy them; it says how they are coded and tested.

`types.ts` is not touched. `check.ts` is not touched: it already calls `judge` and the default `nameProvider`.

## Architecture

```mermaid
flowchart LR
    Check["check()"] --> Name["nameProvider"]
    Name --> Data["popular-npm.json, popular-pypi.json,\nknown-confusions.json (static imports)"]
    Check --> Judge["judge()"]
    Judge --> Rules["RULES table (ordered)"]
    Judge --> Reasons["reasons()"]
    Judge --> Sugg["suggestion()"]
    Judge --> Seams["seams()"]
```

## Components and Interfaces

### Judge (`packages/core/src/judge.ts`)

Public API is unchanged: `judge(ref, signals, ctx): Verdict`, plus `POLICY_VERSION = '0.3.0'`.

Internals are small pure functions over a signal list:

```ts
interface Rule {
  id: string;                       // '1' ... '9b', '10'
  action: Action;
  diagnosis: Diagnosis;
  headline: string;                 // may contain {ecosystem}
  match(signals: Signal[]): Signal[] | undefined; // the signals that made it match
}
const RULES: Rule[]; // in the order of the Rule_Table, rule 10 last (matches with [])
```

- `match` returns the matching signals, so `reasons()` can list them first (R2.2). Rule 10 always matches, so the loop always ends.
- `reasons(deciding, signals, ref, ruleId)`: deciding summaries, then the other signals sorted by strength (decisive, strong, weak) with a stable sort that keeps input order, which is provider order. Rule 2 builds its first reason from the `MAL-` ids found in `osv.malware` evidence values. Blank summaries use a fixed sentence per signal id. Duplicates are removed and the list is cut to 3. ALLOW returns `[]`.
- `suggestion(signals, ref)`: first `suggested alternative` evidence on a `name` organ signal, else on a `medium` organ signal. Unset when equal to `ref.normalizedName` or when the action is ALLOW.
- `seams(signals)`: iterate the organ order `registry, osv, name, grimoire, ledger, clock, medium, eye`, keep the organs present, map to the worlds table. Duplicates are impossible by construction.
- The whole body is wrapped in `try/catch`. On an unexpected error it returns a REVIEW / FOG verdict, never ALLOW (R1.5).
- Headline: `rule.headline.replace('{ecosystem}', ref.ecosystem)`. All headlines are at most 80 characters.

### Name provider (`packages/core/src/providers/name.ts`)

```ts
export interface NameData {
  popular: { npm: string[]; pypi: string[] };
  confusions: Record<string, string>; // sha256(ecosystem:normalizedName) -> real package
}
export function createNameProvider(data: unknown): SignalProvider;
export const nameProvider: SignalProvider; // createNameProvider(defaultData)
```

**Static imports (R5.7 to R5.9).** The default data is loaded with plain static imports:

```ts
import popularNpm from '../../../../data/popular-npm.json';
import popularPypi from '../../../../data/popular-pypi.json';
import knownConfusions from '../../../../data/known-confusions.json';
```

`tsconfig.base.json` already has `resolveJsonModule: true` and `moduleResolution: Bundler`, so no config change is needed. esbuild inlines static JSON imports, which makes the Vercel bundle of `api/` self-contained. There is no `fs`, no `readFileSync`, no `import.meta.url` path for these files. Under Vitest and `tsx` the same imports work unchanged. Import attributes (`with { type: 'json' }`) are not used, to match the bundler resolution already in place.

**Shape validation (R5.5).** `createNameProvider(data: unknown)` validates once at creation with a small type guard `parseNameData(data): NameData | undefined`. It requires `popular.npm` and `popular.pypi` to be arrays of strings and `confusions` to be a plain object whose values are all strings. Anything else gives `undefined`, and the provider then returns `[]` for every call. Each `collect` is also wrapped in `try/catch` returning `[]`. The default export validates the three imported files the same way.

**Algorithm.** `collect(ref, ctx)` ignores `ctx.offline` and never uses the network (R5.6).

1. `n = ref.normalizedName`, `eco = ref.ecosystem`.
2. If `n` is in the popular set of `eco`, return `[]` (R5.4). This check comes first, so a real package that is close to another real package is never flagged (R5.10).
3. Confusion: `key = sha256(eco + ':' + n)` as lowercase hex (`node:crypto` `createHash`). If `confusions[key]` is a string, emit one signal with that value as the match.
4. Else edit distance: find a popular name `p` with `d(n, p) = 1` and `n.length >= 4`, or `d(n, p) = 2` and `n.length >= 8`. Pick the smallest distance, then the first in list order, for a deterministic result.
5. Emit one `name.lookalike` signal: `organ: 'name'`, `strength: 'strong'`, a plain-English `summary`, and one Evidence `{ label: 'suggested alternative', value: p, source: 'data/popular-<eco>.json' or 'data/known-confusions.json', observedAt: ctx.now.toISOString() }`.

`levenshtein(a, b, max)` is a small pure helper in the same file, with an early exit when the length difference exceeds `max`. The lists hold about 300 names, so a linear scan is cheap. Only hashes of confusions are stored. No plaintext of the confused name appears in code, data, tests or specs.

### Hook formatter (`packages/cli/src/index.ts`)

Only `formatHookMessage(verdict, color)` changes. Signature, header, reason and evidence lines stay as they are.

- When `verdict.suggestion` exists, the suggestion line becomes `Did you mean: <name>?` with no space before `?` (it is currently `<name> ?`). `<name>` is `clean(suggestion.name)`.
- The `Fix: replace <package> with <name>, then retry.` line is added only when the action is BLOCK, directly after the suggestion line (already the case in the code). For REVIEW the last line stays the allowlist sentence.
- Without a suggestion nothing changes: no `Did you mean` line, same Fix or allowlist line.
- The 5-line cap stays (`lines.slice(0, 5)`). The longest case is header, reason, evidence, suggestion, fix, which is exactly 5.

Tests in `packages/cli/test/check.test.ts`: the existing expectation `'Did you mean: jscodeshift ?'` in "prints the block message without colors..." is changed to `'Did you mean: jscodeshift?'`. Added examples: the Fix line follows the suggestion line for BLOCK; a REVIEW verdict with a suggestion has the `Did you mean` line and no Fix line; no output exceeds 5 lines. Example-based, since the formatter is a small side-effect-free string function with a few fixed cases.

### Reference data (`data/`)

- `popular-npm.json`: about 200 real npm names, in normalized form.
- `popular-pypi.json`: about 100 real PyPI names, in normalized form.
- `known-confusions.json`: `{ "<sha256 hex>": "<real package>" }` with the one npm entry of the product brief, computed by a one-off script that is not committed. The tests use fictional names only (R6.5).

## Data Models

`NameData` above is the only new type, local to `name.ts`. It does not redefine any contract type.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties bridge human-readable specs and machine-verifiable guarantees.*

All Judge properties use one generator: `arbSignals`, a list of 0 to 8 signals with an id drawn from the contract `SignalId` set, the organ that owns that id, any strength, a non-blank or blank summary, and at least one Evidence item (some labelled `suggested alternative`). `arbRef` builds a `PackageRef` with fictional names.

### Property 1: Monotonicity (I1)

For any signal list `S` and any signal `x`, the rank of `judge(ref, [...S, x]).action` is at most the rank of `judge(ref, S).action`, with ALLOW > REVIEW > BLOCK.

**Validates: Requirements 1.1, 7.1**

### Property 2: Fog is never ALLOW (I2)

For any signal list that contains `net.unreachable` from organ `registry`, the action is not ALLOW.

**Validates: Requirements 1.1, 7.1**

### Property 3: Medium under control (I3)

For any signal list `S`, the action of `judge(ref, [medium.incoherent])` is never BLOCK. For any `S`, the action of `judge(ref, [...S, medium.incoherent])` is never more favourable than the action for `S`, so REVIEW or BLOCK never becomes ALLOW. For any `S` whose action is not BLOCK, adding `medium.incoherent` does not give BLOCK.

**Validates: Requirements 1.1, 7.1**

### Property 4: Honest suggestion (I4)

For any `ref` and signal list, if `verdict.suggestion` is set then its `name` differs from `ref.normalizedName`, and the verdict is not ALLOW. Its `from` is `name` whenever a `name` organ signal carries a suggested alternative that differs from the package.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 7.1**

### Property 5: Reasons for every non-ALLOW verdict (I8)

For any signal list, a non-ALLOW verdict has 1 to 3 non-blank reasons, and an ALLOW verdict has none. The headline is at most 80 characters, and `policyVersion` is `0.3.0`.

**Validates: Requirements 1.2, 1.3, 2.1, 2.4, 7.1**

### Property 6: A decisive signal never gives ALLOW

For any signal list containing a signal of strength `decisive`, the action is not ALLOW.

**Validates: Requirements 1.1, 7.1**

### Property 7: Seams match the organs that spoke

For any signal list, `verdict.seams` has exactly one seam per organ present in the list, in the order registry, osv, name, grimoire, ledger, clock, medium, eye, with no duplicate organ.

**Validates: Requirements 4.1, 4.2, 4.3**

### Property 8: The Judge is total

For any signal list, including blank summaries and any order, `judge` returns a Verdict and does not throw.

**Validates: Requirements 1.4, 1.5**

### Property 9: Popular names are never flagged

For any name `p` in the popular list of an ecosystem (including names at distance 1 or 2 from another popular name), `createNameProvider(data).collect(ref(p))` returns `[]`. Run over `fc.constantFrom(...list)` for each ecosystem, with the real data and with a generated list that contains close pairs.

**Validates: Requirements 5.4, 5.10**

### Property 10: Lookalike signals are well formed

For any generated popular list and any name `n` built by one edit (insert, delete, substitute) of a list name, where `n` is not in the list: the provider emits one `name.lookalike` signal of strength `strong` and organ `name` if `n.length >= 4`, and `[]` otherwise. For two edits the same holds with `n.length >= 8`, only when no list name is closer. Every emitted signal has an Evidence item labelled `suggested alternative` whose value is a list name.

**Validates: Requirements 5.2, 5.3, 5.6**

### Property 11: Malformed data gives an empty list

For any value that does not match the `NameData` shape (generated with `fc.anything()`), `createNameProvider(value).collect(...)` resolves to `[]` and does not throw.

**Validates: Requirements 5.5**

## Error Handling

- Judge: any internal error returns REVIEW / FOG with a fixed reason. It never returns ALLOW and never throws.
- Name provider: malformed data, a missing ecosystem list, or any exception returns `[]`. This is not a favourable signal, because the missing check only removes a hint; registry and other organs still decide.
- Blank signal summaries are replaced by fixed English sentences.

## Testing Strategy

Vitest and fast-check, at least 100 runs per property. Each property test carries `// Feature: s3-judge, Property N: <title>`. No network, no `demo:build`.

**Property tests**
- `packages/core/test/judge.property.test.ts`: Properties 1 to 8.
- `packages/core/test/name.property.test.ts`: Properties 9 to 11. `createNameProvider` receives injected data, so tests use fictional names.

**Unit tests**
- `judge.test.ts`: one example per row of the Rule_Table (1 to 10, including 9b and the `eye.network` alone case), rule 2 reason built from `MAL-` ids, strength ordering of reasons, name over medium suggestion priority, and the seam worlds table.
- `name.test.ts`: confusion-map hit (a fictional name hashed in the test), distance 1 at 4 characters, no flag at 3 characters, distance 2 at 8 characters, no flag at 7 characters, popular name returns `[]`, `ctx.offline` true and false give the same result.
- `data.test.ts`: the three JSON files have the expected shape and size, popular lists are normalized, and a scan of `data/`, `packages/` and `.kiro/specs/s3-judge/` finds no plaintext of the confused name (compared by hashing every token, not by writing the name in the test).
- Static source test (R5.9), in `name.test.ts`: read `packages/core/src/providers/name.ts` as text and assert it contains none of `fs`, `readFile`, `readFileSync`, and no import from `fs` or `node:fs`. The API build is never run.
- `packages/cli/test/check.test.ts` (R8.5): see the Hook formatter section.

**Demo agreement test** (`packages/core/test/demoAgreement.test.ts`, example-based, not a property: four fixed inputs)
- For each of the 4 files in `demo/verdicts/` (`npm__demo-ghost-lib`, `npm__demo-healthy-lib`, `npm__demo-possessed-lib`, `npm__demo-snooper-lib`), read the file with `readFile`, build the `PackageRef` from its `package` field, and run `check(ref, { now: new Date('2026-11-30T00:00:00Z'), offline: true, timeoutMs: 4000, fixturesDir: 'demo/fixtures' })` with the default providers.
- Assert `action` and `diagnosis` equal those in the file. Headline and reasons are not compared.
- The test only reads the verdict files. It never writes them and never runs `demo:build`.
- If a demo file disagrees with the Judge, the test fails and a human decides which side is wrong.

PBT applies because the Judge and the name check are pure functions over a large input space. The CLI, web and file-based checks stay example-based.
