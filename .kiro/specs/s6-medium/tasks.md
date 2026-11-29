# Implementation Plan: s6-medium

## Overview

Implement the Medium provider in TypeScript as one file, `packages/core/src/providers/medium.ts`, built from small pure helpers (`neutralizeDelimiters`, `buildPrompt`, `parseMediumAnswer`, `toSignal`, `mediumCachePath`) and thin I/O helpers for the registry fixture and the disk cache. `callGroq` is injected through `mediumProviderFactory`, so no test touches the network. `types.ts` and `judge.ts` are not modified. Tests follow the existing layout (`packages/core/test/providers/`), as for the Ledger provider.

## Tasks

- [x] 1. Add demo fixtures for the Medium
  - [x] 1.1 Create the fixtures
    - Create `demo/fixtures/medium/` with one incoherent answer for `demo-possessed-lib` (matching `possessed.json`), one coherent answer for `demo-clock-old`, and one corrupted file for the corrupt-cache test. Name files `<ecosystem>__<name>.json`.
    - Check `demo/fixtures/registry/` for the registry fixtures needed (description, `dist-tags.latest`, `scripts`); add small harmless fake ones only where missing.
    - All fixture packages are fake and harmless; all text is English.
    - _Requirements: 3.1, 6.1, 6.6, 10.4, 10.6_

- [x] 2. Implement pure helpers in `medium.ts`
  - [x] 2.1 Implement prompt, parsing and signal helpers
    - Export `MediumAnswer`, `PackageInfo`, `DATA_OPEN`, `DATA_CLOSE`.
    - `neutralizeDelimiters`: replace every delimiter occurrence with a visibly altered form.
    - `buildPrompt`: layout from the design, intent and Package_Info neutralized, description and scripts length-capped, each delimiter present exactly once.
    - `parseMediumAnswer`: strip an optional ```` ```json ```` fence, `JSON.parse`, strict validation, ignore extra fields, return `undefined` otherwise.
    - `toSignal`: return `undefined` when `coherent` is true; otherwise one weak `medium.incoherent` signal with the evidence layout (actual function, optional suggestion, justification) and a one-sentence summary naming the package.
    - Import all contract types from `../types.js`; define no local equivalents.
    - _Requirements: 1.2, 1.3, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 8.3_

  - [x] 2.2 Write property test for answer round trip
    - **Property 3: Answer round trip**
    - **Validates: Requirements 4.1, 6.4**

  - [x] 2.3 Write property test for invalid answers
    - **Property 4: Invalid answers never produce a signal** (parser part: non-JSON text, missing fields, wrong types, non-boolean `coherent` give `undefined`)
    - **Validates: Requirements 4.2, 4.3, 4.4**

  - [x] 2.4 Write property test for the data block
    - **Property 5: Package content stays inside the data block**
    - **Validates: Requirements 5.1, 5.2, 5.4**

  - [x] 2.5 Write property test for evidence and summary
    - **Property 2: Evidence and summary reflect the answer**
    - **Validates: Requirements 2.3, 2.4, 2.5, 2.6**

  - [x] 2.6 Write unit tests for the helpers
    - Prompt contains the ignore-instructions line and all five field names.
    - Fenced JSON is accepted; extra fields are ignored.
    - _Requirements: 5.2, 5.3, 4.1_

- [x] 3. Implement I/O helpers and `collect`
  - [x] 3.1 Implement fixture reading and cache helpers
    - `readPackageInfo`: read `fixturePath(fixturesDir, ecosystem, normalizedName)`, take `description` and the `scripts` of the `dist-tags.latest` version, drop non-string values, return `undefined` on missing file, invalid JSON or unexpected shape.
    - `mediumCachePath(fixturesDir, ref)`: `<fixturesDir>/medium/<ecosystem>__<safeName>.json` with the same sanitising as `fixturePath`.
    - Cache read (invalid or corrupt means absent) and cache write (create directory, swallow errors).
    - _Requirements: 3.1, 3.3, 6.1, 6.4, 6.5, 6.6_

  - [x] 3.2 Implement `mediumProviderFactory` and export `mediumProvider`
    - `MediumProviderOptions` with `callGroq`, `getApiKey`, `model`; defaults use the real `callGroq` and `process.env.GROQ_API_KEY`.
    - Flow from the design: empty list when `fixturesDir` is undefined or intent is empty; read fixture; cache first; offline with no valid cache gives `[]`; no key gives `[]`; otherwise one `callGroq` with `ctx.timeoutMs` and `maxRetries: 0`; parse, write cache, build signal.
    - Whole body in one `try/catch` returning `[]`; never log the key or the prompt; no stdout or stderr output.
    - Name the factory `mediumProviderFactory` (not `create...Provider`) so the smoke test keeps working.
    - _Requirements: 1.1, 1.4, 3.2, 3.4, 4.5, 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2_

  - [x] 3.3 Write property test for cache behaviour
    - **Property 6: Cache first, and offline reads only the cache**
    - **Validates: Requirements 6.1, 6.2, 6.3**

  - [x] 3.4 Write property test for offline replay
    - **Property 7: Online answers are cached and replayable offline**
    - **Validates: Requirements 6.4**

  - [x] 3.5 Write property test for the timeout
    - **Property 8: Timeout is taken from the context**
    - **Validates: Requirements 7.3, 7.5**

  - [x] 3.6 Write property test for the signal condition
    - **Property 1: Signal appears exactly when the answer is valid and incoherent**
    - **Validates: Requirements 1.3, 1.4, 2.1, 2.2, 8.3**

  - [x] 3.7 Write property test for invalid answers through `collect`
    - **Property 4: Invalid answers never produce a signal** (`collect` part: mocked invalid text gives `[]` and nothing is cached)
    - **Validates: Requirements 4.2, 4.3, 4.4**

  - [x] 3.8 Write property test for fail-safe behaviour
    - **Property 9: collect never rejects and never favours**
    - **Validates: Requirements 8.1, 8.2**

  - [x] 3.9 Write unit tests for `collect`
    - Provider shape (organ `medium`); fixture lookup by ecosystem and normalized name.
    - Empty list for no `fixturesDir`, missing or corrupt fixture, empty or whitespace intent.
    - Each Groq failure reason (`timeout`, `http_error`, `retries_exhausted`) gives `[]`.
    - Cache write failure still returns the signal; corrupt cache offline gives `[]`, online falls through to Groq.
    - One call with key, no call without key, zero retries.
    - Console and stream spies never see the key or the prompt.
    - Use a temporary copy of the fixtures for cache writes; never modify committed fixtures.
    - _Requirements: 2.1, 2.2, 3.1, 3.2, 3.3, 3.4, 4.5, 6.5, 6.6, 7.1, 7.2, 7.4, 7.5, 7.6, 10.1, 10.2_

- [x] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Judge invariant I3 tests
  - [x] 5.1 Write the I3 test harness in the Medium test files
    - Generate signal lists with fast-check and call `judge` from `packages/core/src/judge.ts`; compare actions through the rank `ALLOW` < `REVIEW` < `BLOCK`. Contain no verdict logic of their own. Do not modify `judge.ts`.
    - _Requirements: 9.3_

  - [x] 5.2 Write property test for monotonicity
    - **Property 10: Adding `medium.incoherent` never lowers the Judge action (I3, part 1)**
    - **Validates: Requirements 9.1, 9.3**

  - [x] 5.3 Write property test for lone `medium.incoherent`
    - **Property 11: `medium.incoherent` alone never gives BLOCK (I3, part 2)**
    - **Validates: Requirements 9.2, 9.3**

- [x] 6. Wire up and run quality gates
  - [x] 6.1 Verify wiring and the quality gates
    - Confirm `mediumProvider` is exported from `packages/core/src/providers/medium.ts` and still passes `packages/core/test/smoke.test.ts`.
    - Confirm no test calls the real network and all code, comments and fixtures are in English.
    - Run `pnpm test` and `pnpm lint` and fix any failure.
    - _Requirements: 1.1, 10.1, 10.5, 10.6_

- [x] 7. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- All tasks are required: the workspace rules demand unit and property tests for every provider, and I3 (5.2, 5.3) is a contract invariant.
- Tests live in `packages/core/test/providers/`, following the Ledger provider layout: unit tests for helpers and `collect` in `medium.helpers.test.ts` (2.6) and `medium.test.ts` (3.9), and each property test in its own file `medium.property.<n>.test.ts` (n is the property number; 2.3 and 3.7 both cover Property 4, so use `medium.property.4a.test.ts` and `medium.property.4b.test.ts`). The I3 generators and judge helpers go in `medium.i3.helpers.ts` (5.1). This keeps tasks of the same wave from writing the same file. Each property test carries the tag `Feature: s6-medium, Property N: ...` and runs at least 100 times.
- The current Judge stub passes I3 only because it ignores `medium.incoherent`. The I3 tests guard the invariant for when the full Judge lands.
- Requirement 10.3 (at least one fast-check test of the Medium besides I3) is met by the property sub-tasks in tasks 2 and 3.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["3.1"] },
    { "id": 2, "tasks": ["3.2"] },
    { "id": 3, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.6", "5.1"] },
    { "id": 4, "tasks": ["3.3", "3.4", "3.5", "3.6", "3.7", "3.8", "3.9", "5.2", "5.3"] },
    { "id": 5, "tasks": ["6.1"] }
  ]
}
```

