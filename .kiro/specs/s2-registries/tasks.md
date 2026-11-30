# Implementation Plan: s2-registries

## Overview

Replace the stubs `registry.ts` and `osv.ts` in `packages/core/src/providers/` with real providers, add the shared `http.ts`, and add demo fixtures. `types.ts` is not modified. Tests use fixtures and an injected fake `fetch`, never the real network. A task is done only when `pnpm test` and `pnpm lint` pass.

## Tasks

- [x] 1. Add demo fixtures
  - Create in `demo/fixtures/registry/`: `npm__demo-healthy-lib.json` (copy of `healthy.json`), `npm__demo-malware-lib.json`, `npm__demo-vulnerable-lib.json` (old, over 100 weekly downloads), one healthy and one ghost PyPI fixture.
  - Create in `demo/fixtures/osv/`: one fixture with a `MAL-` advisory and one with a non-`MAL-` advisory.
  - Fictional packages only, no executable code. Do not modify existing fixtures.
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_

- [x] 2. Implement the shared HTTP client
  - [x] 2.1 Create `packages/core/src/providers/http.ts` with `createSession(ctx, fetchImpl)`
    - Timeout via `AbortSignal.timeout(ctx.timeoutMs)`, identifiable `User-Agent`, per-session `Map` cache keyed by method + url + body, no module-level state.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_
  - [x] 2.2 Write unit tests for `http.ts`
    - User-Agent present, timeout aborts, same URL twice gives one request, two sessions share no cache.
    - _Requirements: 6.2, 6.3, 6.4, 6.5_

- [x] 3. Implement `registryProvider`
  - [x] 3.1 Replace `registry.ts` with `createRegistryProvider`, `registryProvider`, `registryFixturePath`, `evaluateRegistry`, `isExactVersion`
    - npm and PyPI URLs (scoped npm names use `%2F`), npm downloads call, offline fixture path, shared parsing path, try/catch returning `net.unreachable` on any failure, Evidence on every signal.
    - Export `isExactVersion` for reuse by OSV.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 5.1, 5.3, 5.4, 7.1, 7.2, 7.4, 7.6_
  - [x] 3.2 Write property tests for `registryProvider` (fast-check, fake fetch via `createRegistryProvider`)
    - **Property 1: Never throws, always returns an array** (Validates: 3.2)
    - **Property 2: Failures are never favourable and never `registry.not_found`** (Validates: 3.1, 3.3, 7.4, 7.6)
    - **Property 3: Every signal has Evidence** (Validates: 5.1, 5.3, 5.4)
    - **Property 4: Offline mode makes no network call** (Validates: 7.1)
    - **Property 5: Organ and id restriction** (Validates: 1.1)
    - **Property 6: Young only within 30 days** (Validates: 2.1, 2.2)
    - **Property 7: Low downloads only for npm below 100** (Validates: 2.3, 2.4, 2.5)
    - **Property 8: Offline Evidence source and fixture naming** (Validates: 5.4, 7.2)
    - **Property 10: Exact versions only** (Validates: 1.3, 1.4)
  - [x] 3.3 Write unit tests for `registryProvider`
    - 404 gives decisive `not_found`; npm and PyPI URLs incl. `@types%2Fnode`; failed downloads call drops only `low_downloads`; demo fixtures give expected signals.
    - _Requirements: 1.2, 1.5, 1.6, 2.4, 8.1, 8.2_

- [ ] 4. Checkpoint - Ensure all tests pass
  - Ensure `pnpm test` and `pnpm lint` pass, ask the user if questions arise.

- [x] 5. Implement `osvProvider`
  - [x] 5.1 Replace `osv.ts` with `createOsvProvider`, `osvProvider`, `osvFixturePath`, `evaluateOsv`
    - POST to `api.osv.dev/v1/query`; `version` key only when `isExactVersion` returns a bare version; `MAL-` gives `osv.malware` (decisive), others give `osv.vulnerability` (strong); any failure gives `[]`; offline reads the Osv_Fixture; Evidence on every signal.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.2, 5.3, 5.4, 7.1, 7.3, 7.5, 7.6_
  - [x] 5.2 Write property tests for `osvProvider` (fast-check, fake fetch via `createOsvProvider`)
    - **Property 1: Never throws, always returns an array** (Validates: 4.6)
    - **Property 2: Failures return an empty array** (Validates: 4.5, 7.5, 7.6)
    - **Property 3: Every signal has Evidence** (Validates: 5.2, 5.3, 5.4)
    - **Property 4: Offline mode makes no network call** (Validates: 7.1)
    - **Property 5: Organ and id restriction** (Validates: 4.1)
    - **Property 8: Offline Evidence source and fixture naming** (Validates: 5.4, 7.3)
    - **Property 9: OSV advisory mapping** (Validates: 4.2, 4.3)
    - **Property 11: OSV version never contains an operator** (Validates: 4.4, 4.7)
  - [x] 5.3 Write unit tests for `osvProvider`
    - `==2.31` sends `2.31`; range or no version sends no `version`; demo OSV fixtures give `osv.malware` and `osv.vulnerability`.
    - _Requirements: 4.2, 4.3, 4.4, 4.7, 8.3_

- [x] 6. Wire providers and verify fixtures
  - [x] 6.1 Export both providers from the core index and confirm existing consumers still compile
    - Keep names `registryProvider` and `osvProvider`; do not change `types.ts`.
    - _Requirements: 1.1, 4.1_
  - [x] 6.2 Write smoke test for fixtures
    - Required files exist, existing fixtures unchanged, no executable code in fixtures.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_

- [x] 7. Final checkpoint - Ensure all tests pass
  - Ensure `pnpm test` and `pnpm lint` pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional. The steering rule requires unit and property tests per provider, so run them before calling the spec done.
- Property tests use the factories with an injected fetch, never the default instances.
- Tests never use the real network.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2.1"] },
    { "id": 1, "tasks": ["2.2", "3.1"] },
    { "id": 2, "tasks": ["3.2", "3.3", "5.1"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5.2", "5.3", "6.1"] },
    { "id": 5, "tasks": ["6.2"] },
    { "id": 6, "tasks": ["7"] }
  ]
}
```
