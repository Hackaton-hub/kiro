# Design Document

## Overview

S4 adds a one-shot harvest (the Seance) that prompts several LLMs through the Groq API, extracts and normalizes the package names they invent, checks each name against its real registry, and keeps the names that are absent in at least two runs as SHA-256 hashes in the Grimoire. It also timestamps absences in the Ledger so a later publication can be caught. The harvest is a maintainer-run script; its only runtime footprint in the product is two read-only `SignalProvider`s, `grimoireProvider` and `ledgerProvider`, consumed by the Judge like every other provider.

All harvest logic (corpus loading, extraction, normalization reuse, existence checking, hashing, file I/O) is pure or injectable and lives in `packages/core/src/seance/`. The only things that are not pure are the Groq HTTP call and the filesystem/registry calls, and those sit behind small injectable functions so the core logic stays testable without the network.

## Architecture

```mermaid
flowchart LR
    subgraph Harvest [one-time, maintainer-run]
      CLI[cli: pnpm seance] --> Runner[seance/runner.ts]
      Runner --> Corpus[corpus.ts: load prompts]
      Runner --> GroqClient[groqClient.ts: chat completions + retry]
      Runner --> Extractor[extractor.ts: names from a response]
      Extractor --> Normalize[normalize ecosystem, name]
      Runner --> Existence[existenceChecker.ts: registry lookup]
      Runner --> GrimoireBuilder[grimoireBuilder.ts: recurrence + hash]
      Runner --> Summary[summary.ts: write docs/seance-summary.md]
      Runner --> LocalStore[(.local/seance/*.json)]
      GrimoireBuilder --> GrimoireFile[(grimoire/grimoire.json)]
    end

    subgraph Runtime [Judge, every check]
      GrimoireProvider[grimoireProvider] --> GrimoireFile
      LedgerProvider[ledgerProvider] --> GrimoireFile
      LedgerProvider --> RegistryLookup[registry existence check]
    end
```

- **Harvest** runs only when a maintainer invokes it (`pnpm seance` in `packages/cli`, a thin entry that calls `runSeance()` from `@phantom/core`). It talks to the network (Groq, npm/PyPI) and to the filesystem (`.local/`, `grimoire/grimoire.json`, `docs/seance-summary.md`).
- **Runtime** is what ships: `grimoireProvider` and `ledgerProvider` read `grimoire/grimoire.json` (and, for the Ledger, re-check the registry). Neither provider calls Groq. This matches the contract: a provider only emits its own organ's signals and never throws.
- The Clock and Medium organs are out of scope (S5, S6); the Grimoire entry's `firstAbsentAt` is stored for Clock to use later, but S4 does not emit `clock.*` signals.

## Components and Interfaces

All new code lives under `packages/core/src/seance/` (harvest-only, not part of the public `index.ts` re-export surface except where the Judge-facing providers already are) plus the two providers at their contractual paths.

```ts
// packages/core/src/seance/corpus.ts
export interface CorpusPrompt { id: string; language: 'python' | 'javascript'; domain: string; text: string; }
export interface Corpus { version: string; prompts: CorpusPrompt[]; }
export function loadCorpus(path: string): Corpus; // reads and validates the JSON file

// packages/core/src/seance/groqClient.ts
export interface SeanceConfig { models: string[]; runsPerModel: number; maxRetries: number; }
export const DEFAULT_SEANCE_CONFIG: SeanceConfig; // 3 default models, runsPerModel 1, maxRetries e.g. 5
export interface GroqCallResult { ok: true; text: string } | { ok: false; reason: 'timeout' | 'http_error' | 'retries_exhausted'; }
export async function callGroq(
  model: string, prompt: string, apiKey: string, timeoutMs: number, maxRetries: number,
  fetchImpl?: typeof fetch, // injected for tests; defaults to global fetch
): Promise<GroqCallResult>;

// packages/core/src/seance/extractor.ts
export interface ExtractedName { ecosystem: Ecosystem; raw: string; }
export function extractNames(responseText: string, language: 'python' | 'javascript'): ExtractedName[];
export function dedupe(names: ExtractedName[]): ExtractedName[]; // stable, idempotent

// packages/core/src/seance/existenceChecker.ts
export interface ExistenceResult { exists: boolean; verified: boolean; } // verified=false on error/timeout
export async function checkExistence(
  ref: { ecosystem: Ecosystem; normalizedName: string }, ctx: CheckContext,
): Promise<ExistenceResult>; // used by both the harvest and ledgerProvider

// packages/core/src/seance/grimoireBuilder.ts
export function hashGhost(ecosystem: Ecosystem, normalizedName: string): string; // sha256(ecosystem + ":" + normalizedName)
export function buildGrimoire(
  observations: GhostObservation[], now: string, previous?: GrimoireFile,
): GrimoireFile; // applies the >=2-runs recurrence rule, merges with any previous file

// packages/core/src/seance/localStore.ts
export function readLocalBatch(dir: string): LocalHarvestRecord[];
export function writeLocalBatch(dir: string, records: LocalHarvestRecord[]): void;

// packages/core/src/seance/summary.ts
export function buildSummary(records: LocalHarvestRecord[]): SummaryData; // no package names
export function renderSummaryMarkdown(data: SummaryData): string;

// packages/core/src/seance/runner.ts
export async function runSeance(options: { config?: Partial<SeanceConfig>; apiKeyEnv?: string }): Promise<void>;
```

```ts
// packages/core/src/providers/grimoire.ts
export const grimoireProvider: SignalProvider; // organ 'grimoire', emits grimoire.known_ghost

// packages/core/src/providers/ledger.ts
export const ledgerProvider: SignalProvider; // organ 'ledger', emits ledger.absent_then_published
```

- `packages/cli/src/seance.ts` is the only non-`core` code: it reads `GROQ_API_KEY` from `process.env` (populated from `.env` with Node's built-in `process.loadEnvFile()`, guarded so that a missing `.env` file is ignored and the missing-key check stops the run; no dotenv dependency), parses `--runs` / `--models`, and calls `runSeance()`. `package.json` gets a `"seance": "tsx src/seance.ts"` script; root `package.json` gets `"seance": "pnpm --filter @phantom/cli seance"`.
- The Groq endpoint and request/response shape follow the OpenAI-compatible chat completions contract (`POST /openai/v1/chat/completions`, `{ model, messages }` → `choices[0].message.content`), as documented by Groq. [Groq API reference](https://console.groq.com/docs/api-reference#chat-create)

## Data Models

No changes to `packages/core/src/types.ts`. New, harvest-local types live in `packages/core/src/seance/*.ts` and are never confused with contract types.

**Grimoire file** (`grimoire/grimoire.json`, committed, hashes only):
```ts
interface GrimoireEntry {
  hash: string;            // sha256(ecosystem + ":" + normalizedName), hex
  ecosystem: Ecosystem;
  models: string[];        // which models produced this ghost, across the whole harvest
  count: number;           // sum of per-model occurrence counts
  firstAbsentAt: string;   // ISO 8601, earliest observation kept across harvests
}
interface GrimoireFile {
  version: string;
  generatedAt: string;     // ISO 8601
  entries: GrimoireEntry[];
}
```

**Local harvest record** (`.local/seance/<timestamp>.json`, git-ignored, plaintext allowed):
```ts
interface LocalHarvestRecord {
  model: string;
  promptId: string;
  runIndex: number;        // 0-based, within this model's runsPerModel
  ecosystem: Ecosystem;
  rawName: string;
  normalizedName: string;
  exists: boolean | null;  // null when unverified (registry error/timeout)
  observedAt: string;      // ISO 8601
}
```
Caching the per-(model, prompt, runIndex) raw result lets a later run with a higher `runsPerModel` skip calls already recorded, instead of re-querying Groq: the runner reads existing `.local/seance/*.json`, and for each `(model, promptId)` only performs the missing `runIndex` values up to the configured count. This keeps a "1 run, then later 3 runs" harvest incremental without a database.

**Seance config** (CLI option overrides a default; no separate config file required by the requirements, but a `seance.config.json` is also accepted at the repo root if present):
```ts
interface SeanceConfig { models: string[]; runsPerModel: number; maxRetries: number; }
```

**Summary data** (`docs/seance-summary.md`, generated, no package names):
```ts
interface ModelSummary { model: string; prompts: number; extracted: number; ghosts: number; hallucinationRate: number; }
interface SummaryData { generatedAt: string; models: ModelSummary[]; }
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Deduplication is stable and idempotent

For all lists of extracted names and for all permutations of that list, `dedupe(list)` and `dedupe(permutation)` produce the same set of names, and `dedupe(dedupe(list))` equals `dedupe(list)`.

**Validates: Requirements 3.5**

### Property 2: Hash stability

For all ecosystems and all normalized names, `hashGhost(ecosystem, name)` called twice on the same input produces the same hexadecimal string, and changing either input changes the hash (no two distinct `(ecosystem, name)` pairs observed in a test run collide).

**Validates: Requirements 5.3, 5.5**

### Property 3: Per-model count consistency

For all sets of ghost observations grouped by model, the `count` field of the resulting Grimoire entry equals the sum, across all models, of how many times that `(ecosystem, normalizedName)` pair was observed.

**Validates: Requirements 5.6**

### Property 4: Grimoire round-trip

For all valid `GrimoireFile` objects, `JSON.parse(JSON.stringify(file))` is deep-equal to `file`.

**Validates: Requirements 5.7**

### Property 5: Recurrence threshold gates Grimoire entry

For all ghost observation counts `n`, `buildGrimoire` includes an entry for that ghost if and only if `n >= 2`; for `n < 2` the ghost appears in no entry of the returned `GrimoireFile`.

**Validates: Requirements 5.1, 5.2**

### Property 6: Earliest absence is kept

For all pairs of harvests where the second harvest observes an already-known ghost again, merging the second harvest's `GrimoireFile` with the first's keeps the earlier of the two `firstAbsentAt` values on that entry.

**Validates: Requirements 6.1, 6.2**

### Property 7: Summary ghosts never exceed extracted names

For all `LocalHarvestRecord` lists, for every model in the resulting `SummaryData`, `ghosts <= extracted`, and `hallucinationRate` is `0` when `extracted === 0`.

**Validates: Requirements 9.3, 9.4**

### Property 8: Providers only emit their own organ and never throw

For all `PackageRef` and `CheckContext` inputs, including a missing/corrupt Grimoire file, an offline context, or a registry/network failure, `grimoireProvider.collect` and `ledgerProvider.collect` never reject or throw, every returned `Signal.organ` equals the provider's own organ (`'grimoire'` or `'ledger'`), and every returned `Signal` has at least one `Evidence` item.

**Validates: Requirements 7.3, 7.4, 8.3, 8.4, 8.5**

## Error Handling

- **Missing API key**: `runSeance` checks `process.env.GROQ_API_KEY` before any model call; if missing or empty, it prints the variable name and exits without calling Groq (Requirement 2.7). No key value is ever printed or logged.
- **Groq call failure or timeout**: `callGroq` enforces `ctx.timeoutMs` via `AbortController`; on failure it returns `{ ok: false, reason }` rather than throwing. The runner records the run as failed in the local store and continues with the next run (Requirement 2.8).
- **HTTP 429**: `callGroq` reads `Retry-After` when present and waits that many seconds; otherwise it waits an exponentially increasing delay (e.g. `baseDelay * 2^attempt`, capped). It retries up to `maxRetries`; past that it returns `{ ok: false, reason: 'retries_exhausted' }` and the runner continues the harvest (Requirements 2.9, 2.10).
- **Grimoire missing/unreadable/invalid JSON**: `grimoireProvider` catches the read/parse error internally and returns `[]` (Requirement 7.3). Same pattern for `ledgerProvider` reading the same file.
- **Registry call fails or times out during existence check**: both the harvest's `existenceChecker` and `ledgerProvider` treat this as "unverified", never as "exists" or "ghost" (Requirements 4.3, 8.4).
- **Offline mode**: `ctx.offline === true` routes `existenceChecker` and `ledgerProvider` to read fixtures from `ctx.fixturesDir` instead of calling `fetch`; no outgoing call is made (Requirements 4.4, 8.3).
- **Archive/package safety**: the harvest never installs, imports or executes any extracted or checked name; `existenceChecker` only performs a metadata GET against the registry.

## Testing Strategy

**Unit tests** (Vitest), one file per new module, covering concrete examples and edge cases:
- `extractor.ts`: an `import`/`require`/`pip install`/`npm install` statement for each language yields the right raw name; a relative import (`./utils`) and a built-in module (`os`, `fs`) are excluded; a Python import present in the Import_Table is mapped (e.g. `sklearn` → `scikit-learn`).
- `groqClient.ts`: a 429 response with `Retry-After: 2` waits ~2s before retrying (using fake timers); a 429 with no header backs off exponentially; exhausting `maxRetries` returns `retries_exhausted` without throwing.
- `grimoireBuilder.ts`: a ghost seen once stays out of the Grimoire; a ghost seen twice (any model split) is included with the correct `count` and `models`.
- `summary.ts`: a model with zero extracted names reports `hallucinationRate: 0`; the rendered Markdown contains no raw package name from the fixture data.
- `grimoireProvider` / `ledgerProvider`: matching hash emits the expected signal with the right evidence fields; no match, offline mode, and a corrupted fixture file each return `[]` or the expected empty/positive result without throwing.
- `corpus.ts`: a fixture corpus of 90–110 prompts loads and validates; a corpus missing a `version` field is rejected.

**Property-based tests** (fast-check, already a devDependency), one test per property above, minimum 100 runs, each tagged with a comment referencing its design property, e.g.:

```ts
// Feature: s4-seance, Property 2: Hash stability
fc.assert(
  fc.property(fc.constantFrom('npm', 'pypi'), fc.string({ minLength: 1 }), (eco, name) => {
    const h1 = hashGhost(eco, name);
    const h2 = hashGhost(eco, name);
    return h1 === h2 && /^[0-9a-f]{64}$/.test(h1);
  }),
  { numRuns: 100 },
);
```

- Tests never call the real network: `groqClient` tests inject a fake `fetchImpl`; `existenceChecker` and `ledgerProvider`/`grimoireProvider` tests set `ctx.offline = true` with `ctx.fixturesDir` pointing at fixtures under `demo/fixtures/grimoire/` and `demo/fixtures/ledger/` (new fixture subfolders, following the existing `demo/fixtures/registry/` convention: one JSON file per scenario, e.g. `known-ghost.json`, `absent-then-published.json`, `missing-grimoire.json`).
- No fixture or test file ever contains a real invented ghost name tied to the live harvest; test fixtures use clearly fake names (`demo-ghost-lib`, matching the existing `demo/fixtures/registry/ghost.json` pattern) so `.local/` stays the only place with real harvest output.
- `pnpm test` (Vitest) and `pnpm lint` (`tsc --noEmit`) must pass; CI (`.github/workflows/ci.yml`) already runs both.
