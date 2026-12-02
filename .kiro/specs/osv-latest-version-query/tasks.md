# Implementation Plan

Scope: only `packages/core/src/providers/osv.ts`, its tests (`packages/core/test/providers/osv.test.ts`, `packages/core/test/providers/osv.property.test.ts`) and `docs/decisions.md`. Do not modify `judge.ts`, `check.ts`, `registry.ts`, `types.ts`, `http.ts`. All tests use fixtures or an injected `fetchImpl` and never reach the real network. Property tests use no real timers, no `Date.now()` and no fake timers.

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - OSV is queried with the resolved latest version
  - **CRITICAL**: This test MUST FAIL on unfixed code. Failure confirms the bug exists.
  - **DO NOT fix the production code or weaken the test when it fails. This task changes no production file.**
  - **GOAL**: Surface counterexamples showing that the OSV request body has no `version` when the ref has no exact version
  - **Scoped PBT Approach**: Deterministic bug, so scope the test to concrete failing cases
  - Add the test to `packages/core/test/providers/osv.test.ts` using a routing fake `fetchImpl` that answers by URL: `https://registry.npmjs.org/axios` returns `{"dist-tags":{"latest":"1.7.9"}}`, and `https://api.osv.dev/v1/query` records the request body and returns `MAL-2026-2307` only when the body has no `version`, otherwise `{}`
  - Case A (axios, npm, no version, `offline: false`): assert the recorded OSV body contains `version: "1.7.9"` and that the provider emits no signal
  - Case B (`axios@next`, `dist-tags.next = "2.0.0-beta.1"`): assert body `version` is `2.0.0-beta.1`
  - Case C (PyPI `requests`, registry `info.version = "2.31.0"`): assert body `version` is `2.31.0`
  - Case D (npm `^1.2.0`): assert body `version` is the registry latest
  - Run on UNFIXED code. **EXPECTED OUTCOME**: tests FAIL (body has no `version` key, and `osv.malware` is emitted for axios)
  - Document the counterexamples found, for example "axios with registry latest 1.7.9 sends `{package:{name:'axios',ecosystem:'npm'}}` and emits `osv.malware`"
  - _Requirements: 1.1, 1.2, 2.1, 2.4, 2.5, 2.7_

- [x] 2. Implement the fix in `osv.ts` and update the buggy existing test

  - [x] 2.1 Add the pure helpers `resolveLatestVersion` and `remainingMs`
    - Export `resolveLatestVersion(ecosystem, ref, body): string | undefined`. npm: require a record body with a record `dist-tags`, return `dist-tags[ref.version]` when it is a non-empty string, otherwise `dist-tags.latest` when it is a non-empty string. PyPI: return `body.info.version` when it is a non-empty string. Anything else returns `undefined`. No I/O, no clock, no throw path.
    - Export `remainingMs(deadline: number, nowMs: number): number` returning `Math.max(0, deadline - nowMs)`
    - Add a code comment above `resolveLatestVersion` stating that ranges use the latest version, not the highest matching one, because of one extra GET and no semver resolution
    - _Bug_Condition: isBugCondition(input) where ctx.offline = false AND isExactVersion(ref) = none_
    - _Expected_Behavior: resolveLatestVersion returns the dist-tag or latest version (npm) or info.version (PyPI)_
    - _Requirements: 2.1, 2.5, 2.6, 2.7_

  - [x] 2.2 Add registry URL building and version resolution with fallback
    - Add private `latestVersionUrl(ref)`: npm `https://registry.npmjs.org/` + `normalizedName` with `/` replaced by `%2F`; PyPI `https://pypi.org/pypi/${encodeURIComponent(normalizedName)}/json`. Use `ref.normalizedName` and do not write another normalizer.
    - Add `tryResolve(ref, ctx, fetchImpl, deadline)` that uses `createSession` with a derived context whose `timeoutMs` is `remainingMs(deadline, Date.now())`. It returns `undefined` when the budget is 0, the status is not 200, or anything throws. It never throws.
    - Change `buildQuery(ref, resolvedVersion?)` so the version is `isExactVersion(...) ?? resolvedVersion`, and the `version` key is absent when both are absent and is never an empty string
    - _Bug_Condition: isBugCondition(input) from design_
    - _Expected_Behavior: OSV body carries the resolved version; registry failure keeps today's unversioned query_
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 2.3 Share one deadline in `collectOnline`
    - Compute `deadline = Date.now() + ctx.timeoutMs` once at the start. Call `tryResolve` only when `isExactVersion` returns none.
    - Compute `remaining = remainingMs(deadline, Date.now())` after the registry call. If `remaining <= 0`, return `[]` without calling OSV.
    - Create the OSV session with `{ ...ctx, timeoutMs: remaining }`, POST `buildQuery(ref, resolved)`, return `[]` on non-200, and map with `evaluateOsv` unchanged
    - Keep `collectOffline`, `evaluateOsv`, `advisoryIds`, `osvFixturePath`, `createOsvProvider`, `osvProvider` and the `try/catch` in `collect` unchanged. Offline mode makes no registry call.
    - _Bug_Condition: isBugCondition(input) from design_
    - _Expected_Behavior: expectedBehavior(result) from design_
    - _Preservation: Preservation Requirements from design (3.1 to 3.7)_
    - _Requirements: 2.3, 2.6, 3.1, 3.2, 3.3, 3.6_

  - [x] 2.4 Update the existing test that encodes the buggy behavior
    - In `packages/core/test/providers/osv.test.ts`, change `omits the version key for %s range/no version (%s)` so its fake registry fails (rejected fetch or 500). It then asserts the OSV body has no `version` key, which is the fallback case. Keep the `npm`/`pypi` and range/undefined table rows.
    - Adjust the call count expectation to match the registry call plus the OSV call, or capture only the OSV call. This is the only existing test whose expectations change.
    - _Requirements: 2.3, 3.3_

  - [x] 2.5 Verify the bug condition exploration test now passes
    - **Property 1: Expected Behavior** - OSV is queried with the resolved latest version
    - **IMPORTANT**: Re-run the SAME test from task 1. Do NOT write a new test.
    - **EXPECTED OUTCOME**: Test PASSES (confirms the bug is fixed)
    - _Requirements: 2.1, 2.4, 2.5, 2.7_

- [x] 3. Write Property 1 property-based test: resolved version is sent to OSV
  - **Property 1: Bug Condition** - Resolved version reaches the OSV body
  - In `packages/core/test/providers/osv.property.test.ts` (fast-check): for any online ref without an exact version (absent, range, tag, both ecosystems) and any non-empty version string L placed in a generated registry body, assert the recorded OSV body has `version = L`
  - Use a routing fake `fetchImpl`; no real network
  - Must be runnable and able to fail on its own (`vitest --run -t "Property 1"`)
  - _Requirements: 2.1, 2.4, 2.5, 2.7_

- [x] 3.1 Adapt the old Property 11 test to the registry GET (small fix)
  - In `packages/core/test/providers/osv.property.test.ts` only: give `osvProvider properties > Property 11` a fake registry that rejects (any URL other than the OSV query URL) and assert only on the call(s) to `https://api.osv.dev/v1/query`. Keep its assertion unchanged (no version key, or a bare version without operators); same generators and numRuns.
  - Then run `pnpm exec vitest --run packages/core/test/providers` (whole folder, no `-t` filter) and report the Test Files / Tests lines verbatim plus any failing test names
  - _Requirements: 2.3, 3.3_

- [x] 4. Write Property 2 property-based test: exact versions are sent as-is with no registry call
  - **Property 2: Preservation** - Exact versions skip the registry
  - For any ref with an exact version V (npm semver, PyPI `==X`, `===X`, bare), assert the OSV body `version` equals the value returned by `isExactVersion` and the fake fetch saw no registry URL
  - _Requirements: 3.1_

- [x] 5. Write Property 3 property-based test: registry failure falls back without throwing
  - **Property 3: Fallback** - Registry failure never blocks or softens the check
  - For any ref without an exact version and any failure mode (rejected fetch, abort error, status in 300..599, non-JSON body, body without a latest version), assert the OSV body has no `version` key, the provider does not throw, and the OSV response is mapped as before
  - Add example cases for 404, 500, abort error and non-JSON body in `osv.test.ts`
  - _Requirements: 2.3, 3.3_

- [x] 6. Write Property 4 property-based test: offline mode makes no network call
  - **Property 4: Preservation** - Offline reads only fixtures
  - For any generated ref with `offline: true` and a `fetchImpl` that counts calls, assert zero calls and that results come only from `ctx.fixturesDir`
  - Keep the existing fixture tests for `demo-malware-lib`, `demo-vulnerable-lib` and `demo-healthy-lib` passing unchanged
  - _Requirements: 3.2, 3.7_

- [x] 7. Write Property 5 property-based test: helper totality and purity
  - **Property 5: Helper totality and purity**
  - For any ecosystem, ref and arbitrary JSON (`fc.anything()`, `fc.jsonValue()`, including `null`, arrays, wrong types), assert `resolveLatestVersion` returns a non-empty string or `undefined`, does not throw, and returns the same result on a second call
  - Add unit examples: npm latest, dist-tag present, tag absent falls back to latest, range falls back to latest, missing `dist-tags`, empty strings, wrong types, `null`, PyPI `info.version`, missing `info`
  - _Requirements: 2.1, 2.3_

- [x] 8. Write Property 6 property-based test: dist-tag selection
  - **Property 6: Dist-tag selection**
  - For any npm registry body with a generated `dist-tags` map and a ref whose `version` is a tag name, assert the helper returns `dist-tags[tag]` when it is a non-empty string and `dist-tags.latest` otherwise. For PyPI assert it returns `info.version`.
  - Add URL unit tests: `axios` gives `https://registry.npmjs.org/axios`, `@scope/pkg` gives `https://registry.npmjs.org/@scope%2Fpkg`, PyPI `requests` gives `https://pypi.org/pypi/requests/json`, and a normalized name such as `my-pkg` is used as given
  - _Requirements: 2.1, 2.7_

- [x] 9. Write Property 7 property-based test: signal mapping preserved
  - **Property 7: Signal mapping preserved**
  - For any generated OSV advisory id list and any resolved or unresolved version, assert `osv.malware` (decisive) is emitted if and only if some id starts with `MAL-`, `osv.vulnerability` (strong) is emitted if and only if some other id exists, every signal has `organ = "osv"` and at least one `Evidence` item, and only `osv.*` ids are emitted
  - _Requirements: 2.4, 3.4, 3.5, 3.6_

- [x] 10. Write Property 8 tests: bounded total time
  - **Property 8: Bounded total time**
  - [x] 10.1 Property-based test for `remainingMs`
    - For any integers `deadline` and `nowMs`, assert `remainingMs(deadline, nowMs) = max(0, deadline - nowMs)` and is never negative
    - For any start `s`, `timeoutMs` T, registry start `n1 >= s` and duration `e` with `0 <= e <= remainingMs(s + T, n1)`, assert `(n1 + e - s) + r2 <= T` when `n1 + e <= s + T`, and `r2 = 0` otherwise, where `r2 = remainingMs(s + T, n1 + e)`
    - No real timers, no `Date.now()`, no fake timers
    - Add examples for `deadline > nowMs`, equal, and `deadline < nowMs` (returns 0)
    - _Requirements: 2.6, 3.6_

  - [x] 10.2 Single example test for budget exhaustion
    - Use a fake registry whose promise resolves only when its `AbortSignal` is aborted. Use a small `timeoutMs`.
    - Assert OSV is not called, the result is `[]`, the provider does not throw, and no favourable signal is emitted
    - _Requirements: 2.6, 3.3_

- [x] 11. Write unit tests for the axios regression and request headers
  - Axios regression: registry latest `1.7.9`, OSV returns `[]` for that version, assert no signal
  - Headers: assert both the registry request and the OSV request carry the `User-Agent` set by `createSession`
  - Add the full online flow test with a routing fake `fetchImpl`: registry GET, then OSV POST with the resolved version in the body, and the mapped signal returned
  - _Requirements: 1.2, 2.2, 2.4, 3.6_

- [x] 12. SKIPPED, see note) Write check-level integration test (signal level only)
  - **SKIPPED (not written):** check harness cannot inject fetch for all providers; covered by task 11 full online flow. Only the registry and osv providers expose a fetch factory, so check() with the default 8 providers would reach the real network, and check.ts must not change.
  - Use the existing `check` test harness, with no change to `check.ts`
  - Axios, registry latest `1.7.9`, fake OSV returns `[]` for that version: assert the result contains no `osv.*` signal
  - Registry outage: assert OSV is queried without a version (today's behavior) and the result matches the unversioned OSV response
  - **Do NOT assert on the verdict.** The full Judge is not merged on main yet, so a verdict assertion could pass for the wrong reason.
  - _Requirements: 1.2, 2.3, 2.4_

- [x] 13. Document the range limit in `docs/decisions.md` (required)
  - Add an entry stating that for a range such as `^1.2.0`, the OSV provider queries with the latest published version, not the highest version matching the range
  - Give the reason: resolving ranges needs semver resolution and more registry data; the fix uses one extra GET and keeps the provider simple. Mention the accepted trade-offs: one extra GET and no cache sharing with the registry provider.
  - Keep the entry in English and in the existing format of the file
  - _Requirements: 2.5_

- [ ] 14. Verify preservation tests still pass
  - **Property 2: Preservation** - Exact versions, offline mode, error handling and signal mapping are unchanged
  - Re-run the tests from tasks 4, 6 and 9 and the existing offline fixture tests. Do NOT write new tests.
  - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [ ] 15. Checkpoint - Ensure all tests pass
  - Run `pnpm test` and `pnpm lint`. Both must pass.
  - Confirm that only `osv.ts`, its tests and `docs/decisions.md` changed, and that `judge.ts`, `check.ts`, `registry.ts` and `types.ts` are untouched
  - Ask the user if questions arise.
