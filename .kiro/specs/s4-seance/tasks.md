# Implementation Plan: S4 Séance, Grimoire and Ledger

## Overview

TypeScript, in `packages/core` (logic) with a thin entry in `packages/cli`. Tasks are ordered so that a 1-run harvest can be started tonight after checkpoint 8 (corpus, extractor, existence check, Groq client, Grimoire, summary, runner, CLI). The two providers and their fixtures come after. `packages/core/src/types.ts` is never modified. A task is done only when `pnpm test` and `pnpm lint` pass. Tests never call the real network.

## Tasks

- [x] 1. Prompt corpus and environment
  - [x] 1.1 Create the corpus loader and corpus file
    - Add `packages/core/src/seance/corpus.ts` (`loadCorpus`, validation of `version`, ids, language, domain)
    - Add the versioned corpus JSON with 90 to 110 Python and JavaScript prompts under `data/`
    - Add `GROQ_API_KEY=` to `.env.example`
    - _Requirements: 1.1, 1.2, 1.3, 2.6_

  - [ ]* 1.2 Write unit tests for the corpus loader
    - Real corpus loads with 90 to 110 prompts; a corpus without `version` is rejected
    - _Requirements: 1.1, 1.2, 10.1_

- [x] 2. Name extraction
  - [x] 2.1 Implement the extractor and the Import_Table
    - Add `packages/core/src/seance/extractor.ts` with `extractNames` and `dedupe`, and the import-name table (`sklearn` to `scikit-learn`, etc.)
    - Handle `import`, `require`, `pip install`, `npm install`; exclude relative paths and built-ins
    - Call `normalize(ecosystem, name)` from `core/src/normalize.ts`; do not write another normalizer
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

  - [x] 2.2 Write property test for deduplication
    - **Property 1: Deduplication is stable and idempotent**
    - **Validates: Requirements 3.5, 10.3**

  - [ ]* 2.3 Write unit tests for the extractor
    - One example per statement type and language, relative and built-in exclusion, Import_Table mapping
    - _Requirements: 3.1, 3.2, 3.4_

- [x] 3. Existence check
  - [x] 3.1 Implement `checkExistence`
    - Add `packages/core/src/seance/existenceChecker.ts`: metadata GET only, identifiable User-Agent, response cache, `ctx.timeoutMs`
    - Return `verified: false` on error or timeout; read `ctx.fixturesDir` when `ctx.offline`
    - Never install, import or execute the package
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [ ]* 3.2 Write unit tests for the existence checker
    - Fake `fetch` and offline fixtures: exists, absent, timeout and error give unverified, no outgoing call offline
    - _Requirements: 4.1, 4.3, 4.4, 10.2_

- [x] 4. Groq client
  - [x] 4.1 Implement `callGroq` and the default config
    - Add `packages/core/src/seance/groqClient.ts` with `DEFAULT_SEANCE_CONFIG` (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, 1 run, `maxRetries`)
    - Timeout through `AbortController`; HTTP 429 uses `Retry-After` or exponential backoff; returns `{ ok: false, reason }`, never throws; injectable `fetchImpl`
    - _Requirements: 2.1, 2.2, 2.8, 2.9, 2.10_

  - [ ]* 4.2 Write unit tests for the Groq client
    - Fake `fetch` and fake timers: success, timeout, 429 with `Retry-After`, 429 without header, `retries_exhausted`
    - _Requirements: 2.8, 2.9, 2.10, 10.2_

- [x] 5. Grimoire builder
  - [x] 5.1 Implement `hashGhost` and `buildGrimoire`
    - Add `packages/core/src/seance/grimoireBuilder.ts`: `sha256(ecosystem + ":" + normalizedName)` in hex, keep only ghosts seen in at least 2 runs, `{ hash, ecosystem, models, count, firstAbsentAt }`, merge with a previous file keeping the earlier `firstAbsentAt`
    - Output has no plaintext name
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2_

  - [x] 5.2 Write property test for hash stability
    - **Property 2: Hash stability**
    - **Validates: Requirements 5.3, 5.5, 10.3**

  - [x] 5.3 Write property test for per-model counts
    - **Property 3: Per-model count consistency**
    - **Validates: Requirements 5.6, 10.3**

  - [ ]* 5.4 Write property test for the Grimoire round-trip
    - **Property 4: Grimoire round-trip**
    - **Validates: Requirements 5.7**

  - [ ]* 5.5 Write property test for the recurrence threshold
    - **Property 5: Recurrence threshold gates Grimoire entry**
    - **Validates: Requirements 5.1, 5.2**

  - [ ]* 5.6 Write property test for earliest absence
    - **Property 6: Earliest absence is kept**
    - **Validates: Requirements 6.1, 6.2**

  - [ ]* 5.7 Write unit tests for the Grimoire builder
    - Ghost seen once stays out; ghost seen twice across models is kept with right `count` and `models`; merge keeps earlier date
    - _Requirements: 5.1, 5.2, 5.3, 6.2_

- [x] 6. Local store and summary
  - [x] 6.1 Implement `localStore` and `summary`
    - Add `localStore.ts` (read and write `.local/seance/*.json`, plaintext allowed) and `summary.ts` (`buildSummary`, `renderSummaryMarkdown`, no package names, rate 0 when no names)
    - _Requirements: 2.4, 5.2, 9.1, 9.2, 9.3, 9.4_

  - [ ]* 6.2 Write property test for the summary
    - **Property 7: Summary ghosts never exceed extracted names**
    - **Validates: Requirements 9.3, 9.4**

  - [ ]* 6.3 Write unit tests for the summary
    - Zero extracted names gives rate 0; rendered Markdown contains no fixture package name
    - _Requirements: 9.2, 9.3_

- [x] 7. Runner and CLI
  - [x] 7.1 Implement `runSeance`
    - Add `packages/core/src/seance/runner.ts`: check `GROQ_API_KEY` first and stop naming the variable if empty, loop models, prompts and runs, skip already recorded `(model, promptId, runIndex)`, record failures and continue
    - Extract, normalize, check existence, write local records, write `grimoire/grimoire.json` and `docs/seance-summary.md`
    - Never print environment variable values
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.7, 2.8, 2.10, 5.1, 9.1_

  - [x] 7.2 Add the thin CLI entry and scripts
    - Add `packages/cli/src/seance.ts`: call `process.loadEnvFile()` guarded so a missing `.env` is ignored (the missing-key check then stops the run); no dotenv dependency
    - Parse `--runs` and `--models` (CLI wins over config), call `runSeance()`
    - Add `"seance": "tsx src/seance.ts"` in `packages/cli/package.json` and `"seance": "pnpm --filter @phantom/cli seance"` in the root `package.json`
    - _Requirements: 2.2, 2.3, 2.5, 2.7_

- [x] 8. Checkpoint - A 1-run harvest can run
  - Ensure `pnpm test` and `pnpm lint` pass, ask the user if questions arise.

- [ ] 9. Providers
  - [ ] 9.1 Add fixtures
    - Create `demo/fixtures/grimoire/` (`known-ghost.json`, `missing-grimoire.json`, a corrupted file) and `demo/fixtures/ledger/` (`absent-then-published.json`, `still-absent.json`)
    - Use fake names only (`demo-ghost-lib`)
    - _Requirements: 10.2_

  - [ ] 9.2 Implement `grimoireProvider`
    - Add `packages/core/src/providers/grimoire.ts`: hash the ref, emit one `grimoire.known_ghost` with Evidence "invented by" / "N/M models" / `seance:YYYY-MM-DD`; return `[]` when the file is missing, unreadable or invalid; never throw
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [ ] 9.3 Implement `ledgerProvider`
    - Add `packages/core/src/providers/ledger.ts`: on a Grimoire match and a name that now exists, emit one `ledger.absent_then_published` with Evidence for `firstAbsentAt` and the existence check, each with a source
    - Use `checkExistence`; honor `ctx.offline`, `ctx.fixturesDir`, `ctx.timeoutMs`; return `[]` on check failure; never throw
    - Export both providers from the `core` index
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

  - [ ] 9.4 Write unit tests for `grimoireProvider`
    - Match, no match, missing file, corrupted file, offline
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 10.1_

  - [ ] 9.5 Write unit tests for `ledgerProvider`
    - Absent then published, still absent, existence check failure, offline
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 10.1_

  - [ ] 9.6 Write property test for `grimoireProvider`
    - **Property 8: Providers only emit their own organ and never throw**
    - **Validates: Requirements 7.3, 7.4, 10.1**

  - [ ] 9.7 Write property test for `ledgerProvider`
    - **Property 8: Providers only emit their own organ and never throw**
    - **Validates: Requirements 8.3, 8.4, 8.5, 10.1**

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Ensure `pnpm test` and `pnpm lint` pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Property tests use fast-check with at least 100 runs and a `// Feature: s4-seance, Property N` comment.
- Real ghost names stay in `.local/`; fixtures and tests use fake names only.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "4.1", "5.1"] },
    { "id": 1, "tasks": ["1.2", "2.2", "3.2", "4.2", "5.2", "6.1"] },
    { "id": 2, "tasks": ["2.3", "5.3", "6.2", "7.1", "9.1"] },
    { "id": 3, "tasks": ["5.4", "6.3", "7.2", "9.2", "9.3"] },
    { "id": 4, "tasks": ["5.5", "9.4", "9.6"] },
    { "id": 5, "tasks": ["5.6", "9.5", "9.7"] },
    { "id": 6, "tasks": ["5.7"] }
  ]
}
```
