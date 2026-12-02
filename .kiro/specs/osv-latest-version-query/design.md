# OSV Latest Version Query Bugfix Design

## Overview

When a package reference has no exact version, `osv.ts` sends OSV a query with no `version` field. OSV then returns every advisory ever filed for the package, and an advisory that only affects an old release (for example `MAL-2026-2307` for axios) makes the current release look like malware.

The fix resolves a concrete version before querying OSV. For a ref without an exact version, online, the provider reads the registry document, picks a version with a small pure helper, and sends that version to OSV. If anything goes wrong during resolution, the provider falls back to today's behavior (query without a version). OSV does all range filtering; the provider maps the response as before.

Scope: only `packages/core/src/providers/osv.ts` and its tests (`packages/core/test/providers/osv.test.ts`, `osv.property.test.ts`). `judge.ts`, `check.ts`, `registry.ts` and `types.ts` are not modified. The only other file changed is `docs/decisions.md`, which receives the documented range limit (required deliverable).

Grounding in the current code:

- `buildQuery(ref)` builds the OSV body and sets `version` only when `isExactVersion(ref.ecosystem, ref.version)` returns a value.
- `collectOnline` creates a session with `createSession(ctx, fetchImpl)` and POSTs the body.
- `createSession` (`http.ts`) applies the timeout per request with `AbortSignal.timeout(ctx.timeoutMs)`, sets the `User-Agent`, and throws on network error or timeout. It has no notion of a shared deadline.
- `registry.ts` has `registryUrl` and `npmName` but does not export them, and it must not change. `osv.ts` gets its own small URL builder.
- `collect` wraps everything in `try/catch` and returns `[]`.

Known limit (documented in `docs/decisions.md`, not fixed): for a range such as `^1.2.0`, the provider uses the latest published version, not the highest version matching the range.

Accepted trade-offs: one extra GET per check, and no cache sharing with the registry provider (that would require changing `check.ts`).

## Glossary

- **Bug_Condition (C)**: The ref has no exact version, the provider runs online, and the OSV query is sent without a version.
- **Property (P)**: The OSV query carries the latest published version (or the matching dist-tag), so only advisories for that release come back.
- **Preservation**: Behavior that must not change: exact versions, offline mode, error handling, signal mapping.
- **Exact version**: A value for which `isExactVersion(ecosystem, version)` returns a string.
- **Latest version**: npm `dist-tags.latest`, PyPI `info.version`.
- **Dist-tag ref**: An npm ref such as `axios@next` whose `version` is a tag name, not a semver.
- **resolveLatestVersion**: New pure, exported helper in `osv.ts` that maps a registry JSON body to a version or `undefined`.
- **Deadline**: A plain number (epoch ms), `startMs + ctx.timeoutMs`, computed once at the start of `collectOnline`.
- **remainingMs**: New pure, exported helper in `osv.ts`: `remainingMs(deadline: number, nowMs: number): number`. It returns `max(0, deadline - nowMs)`.
- **collectOnline**: The function in `osv.ts` that runs the online path.
- **buildQuery**: The function in `osv.ts` that builds the OSV request body.

## Bug Details

### Bug Condition

The bug manifests when the provider runs online for a ref whose version is absent, a range, or a tag. `buildQuery` omits `version` in all three cases, so OSV answers for all releases. `evaluateOsv` then maps any old advisory to `osv.malware` (decisive) or `osv.vulnerability` (strong) for the current release.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type { ref: PackageRef, ctx: CheckContext, registry: RegistryResponse }
  OUTPUT: boolean

  RETURN input.ctx.offline = false
         AND isExactVersion(input.ref.ecosystem, input.ref.version) = none
         AND latestVersion(input.ref, input.registry) = L          // L is defined
         AND NOT (osvRequestBody(input).version = L)
END FUNCTION
```

Here `latestVersion` is the dist-tag-aware selection in `resolveLatestVersion`. When the registry gives no version, the input is outside C and falls under the fallback requirement (2.3).

### Examples

- `phantom check npm axios` (online). Registry `dist-tags.latest = "1.7.9"`. Today the OSV body is `{package:{name:"axios",ecosystem:"npm"}}` and OSV returns `MAL-2026-2307` (affects an old release only), so the provider emits `osv.malware`. Expected: body has `version: "1.7.9"`, OSV returns nothing for it, and the provider emits no signal.
- `axios@next` where `dist-tags.next = "2.0.0-beta.1"`. Expected: body has `version: "2.0.0-beta.1"`.
- `axios@nosuchtag` where the tag is absent. Expected: body has `version` equal to `dist-tags.latest`.
- `@scope/pkg` (npm). Expected: registry GET to `https://registry.npmjs.org/@scope%2Fpkg`.
- `requests` (PyPI, no version). Expected: registry GET to `https://pypi.org/pypi/requests/json`, body has `version: info.version`.
- `npm ^1.2.0`. Expected: OSV is queried with the latest version, not the highest matching one (known limit).
- Registry returns 404, times out, or has no latest. Expected: OSV is queried without a version (today's behavior), and the provider never throws.
- Edge: `axios@1.6.0` (exact). Expected: no registry call, body has `version: "1.6.0"`.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- An exact version is sent to OSV as returned by `isExactVersion`, with no registry lookup (3.1).
- `ctx.offline` reads only `ctx.fixturesDir` and makes no outgoing call, including no registry lookup (3.2).
- Any OSV failure (network error, timeout, non-200, malformed body) returns `[]` and never throws (3.3).
- `MAL-` ids map to `osv.malware` with strength `decisive` (3.4). Other ids map to `osv.vulnerability` with strength `strong` (3.5).
- Only `osv.*` signal IDs are emitted, each with at least one `Evidence` item, and `ctx.timeoutMs` is respected (3.6).
- Tests use fixtures or an injected `fetchImpl` and never reach the real network (3.7).

**Scope:**
All inputs outside C are unaffected. This includes:
- Refs with an exact version (npm `1.2.3`, PyPI `==2.31`, `===2.31`, `2.31`).
- Any call with `ctx.offline = true`.
- The `evaluateOsv` mapping and the offline fixture path.

## Hypothesized Root Cause

1. **Missing version resolution**: `buildQuery` is the only place that decides `version`, and it relies solely on `isExactVersion`. Anything that is not exact produces an unversioned query. This is the primary cause and is confirmed by reading `osv.ts`.
2. **OSV semantics**: A query without `version` returns all advisories for the package. The provider assumes the response describes the current release.
3. **No registry data in the OSV provider**: The provider never reads the registry, so it has no source for the latest version. The registry provider has this data but runs separately, and `check.ts` shares no result with it.
4. **Timeout model**: `createSession` applies `ctx.timeoutMs` per request. Adding a second call naively could double the time. This is not a cause of the bug, but it constrains the fix.

## Correctness Properties

Property 1: Bug Condition - OSV is queried with the resolved latest version

_For any_ online ref without an exact version and any registry response from which `resolveLatestVersion` returns a version L, the fixed provider SHALL send an OSV request whose body contains `version: L`.

**Validates: Requirements 2.1, 2.4, 2.5, 2.7**

Property 2: Preservation - Exact versions are sent as-is with no registry call

_For any_ ref with an exact version V (as defined by `isExactVersion`), the fixed provider SHALL send an OSV request whose body contains V and SHALL make no request to a registry URL.

**Validates: Requirements 3.1**

Property 3: Fallback - Registry failure never blocks or softens the check

_For any_ ref without an exact version and any registry failure (rejected fetch, timeout, non-200, non-JSON body, body without a latest version), the fixed provider SHALL send the OSV request with no `version` field and SHALL NOT throw. The OSV result is mapped exactly as before.

**Validates: Requirements 2.3, 3.3**

Property 4: Preservation - Offline mode makes no network call

_For any_ ref with `ctx.offline = true`, the fixed provider SHALL make zero `fetch` calls and SHALL read only from `ctx.fixturesDir`.

**Validates: Requirements 3.2, 3.7**

Property 5: Helper totality and purity

_For any_ ecosystem, ref and arbitrary JSON value (including `null`, arrays, wrong types), `resolveLatestVersion` SHALL return a non-empty string or `undefined`, SHALL NOT throw, and SHALL return the same result when called twice with the same inputs.

**Validates: Requirements 2.1, 2.3**

Property 6: Dist-tag selection

_For any_ npm registry body with `dist-tags` and a ref whose `version` is a tag name, the helper SHALL return `dist-tags[tag]` when it is a non-empty string, and `dist-tags.latest` otherwise. For PyPI it SHALL return `info.version`.

**Validates: Requirements 2.1, 2.7**

Property 7: Signal mapping preserved

_For any_ OSV response body and any resolved or unresolved version, the provider SHALL emit `osv.malware` (decisive) if and only if some advisory id starts with `MAL-`, and `osv.vulnerability` (strong) if and only if some other id exists. All emitted signals have `organ = "osv"` and at least one `Evidence` item.

**Validates: Requirements 2.4, 3.4, 3.5, 3.6**

Property 8: Bounded total time (pure, no real time)

_For any_ integers `deadline` and `nowMs`, `remainingMs(deadline, nowMs)` SHALL be a non-negative number equal to `max(0, deadline - nowMs)`, so a negative budget is never passed to a request. _For any_ start `s`, `timeoutMs` T, registry start time `n1 >= s` and registry duration `e` with `0 <= e <= remainingMs(s + T, n1)`, the OSV budget `r2 = remainingMs(s + T, n1 + e)` SHALL satisfy `(n1 + e - s) + r2 <= T` whenever `n1 + e <= s + T`, and `r2 = 0` otherwise. When the budget is 0 the provider SHALL return `[]` without calling OSV, never throw, and never emit a favourable signal.

**Validates: Requirements 2.6, 3.3, 3.6**

## Fix Implementation

### Changes Required

**File**: `packages/core/src/providers/osv.ts`

**Functions**: `buildQuery` (changed), `collectOnline` (changed), `resolveLatestVersion` and `latestVersionUrl` (new)

**Specific Changes**:

1. **Pure helper `resolveLatestVersion`** (exported for tests):
   ```ts
   export function resolveLatestVersion(
     ecosystem: Ecosystem,
     ref: Pick<PackageRef, 'version'>,
     body: unknown,
   ): string | undefined
   ```
   - npm: require `body` to be a record with a record `dist-tags`. If `ref.version` is a non-empty string and `dist-tags[ref.version]` is a non-empty string, return it. Otherwise return `dist-tags.latest` if it is a non-empty string.
   - A semver range or an operator string (for example `^1.2.0`) is simply not a key in `dist-tags`, so it falls through to `latest` without extra parsing (2.5).
   - PyPI: require `body.info` to be a record and return `info.version` if it is a non-empty string. The ref version is ignored (PyPI has no dist-tags).
   - Anything else returns `undefined`. The function has no I/O, no clock, and no throw path (read properties only through `isRecord` and `typeof` checks).

2. **URL builder `latestVersionUrl(ref)`** (private, in `osv.ts`):
   - npm: `https://registry.npmjs.org/` + `ref.normalizedName.replace(/\//g, '%2F')`, giving `@scope%2Fname` for scoped names. This mirrors `npmName` in `registry.ts`, which is not exported and must stay untouched. The duplication is one line and is accepted.
   - PyPI: `https://pypi.org/pypi/${encodeURIComponent(ref.normalizedName)}/json`.
   - `ref.normalizedName` is already the output of the single `normalize(ecosystem, name)` function (`core/src/normalize.ts`). The provider does not call another normalizer and does not re-implement one.

3. **`buildQuery(ref, resolvedVersion?)`**: the version is chosen as `isExactVersion(...) ?? resolvedVersion`. When both are absent the body has no `version` key, as today. The key is never set to an empty string.

4. **`collectOnline` flow with a single deadline**:
   ```
   FUNCTION collectOnline(ref, ctx, fetchImpl)
     deadline := Date.now() + ctx.timeoutMs        // clock read at the edge, number from here on
     exact := isExactVersion(ref.ecosystem, ref.version)
     resolved := none
     IF exact = none THEN
       resolved := tryResolve(ref, ctx, fetchImpl, deadline)   // never throws
     END IF
     remaining := remainingMs(deadline, Date.now())
     IF remaining <= 0 THEN RETURN []
     osvCtx := { ...ctx, timeoutMs: remaining }
     session := createSession(osvCtx, fetchImpl)
     res := session.getJson(OSV_QUERY_URL, POST buildQuery(ref, resolved))
     IF res.status != 200 THEN RETURN []
     RETURN evaluateOsv(ref, res.body, ctx.now, OSV_QUERY_URL)
   END FUNCTION

   FUNCTION tryResolve(ref, ctx, fetchImpl, deadline)
     TRY
       remaining := remainingMs(deadline, Date.now())
       IF remaining <= 0 THEN RETURN none
       regCtx := { ...ctx, timeoutMs: remaining }
       res := createSession(regCtx, fetchImpl).getJson(latestVersionUrl(ref))
       IF res.status != 200 THEN RETURN none
       RETURN resolveLatestVersion(ref.ecosystem, ref, res.body)
     CATCH
       RETURN none
   END FUNCTION
   ```

5. **Shared time budget (exact mechanism)**:
   - `createSession` applies `AbortSignal.timeout(ctx.timeoutMs)` to each request, so the budget is shared by passing a derived context with a smaller `timeoutMs` to each session. `http.ts` is not changed (it is outside the allowed scope and not needed).
   - One deadline (a plain number, `startMs + ctx.timeoutMs`) is computed at the start of `collectOnline`. The budget arithmetic lives in the pure helper `remainingMs(deadline: number, nowMs: number): number`, which returns `max(0, deadline - nowMs)` and never a negative value. The provider reads the clock only at the edge, in `collectOnline` and `tryResolve` (`Date.now()`), and passes the numbers to `remainingMs`. The registry request gets `remainingMs(deadline, now)` as its timeout. The OSV request gets `remainingMs(deadline, now)` measured again after the registry call finishes, so the two requests together never exceed `ctx.timeoutMs` (2.6).
   - The registry lookup uses the whole budget, which means a slow registry can leave OSV with little time. This is accepted: the alternative (reserving a fixed share) would lower the chance of a successful lookup on a healthy network and complicates the rule.
   - Registry error or timeout: `tryResolve` returns `none`, and OSV is queried without a version with whatever budget remains. This is today's behavior.
   - Budget exhausted before the OSV call (`remaining <= 0`): the provider returns `[]`. It does not emit a favourable signal. `check`'s existing handling of an empty OSV list and its own deadline stay unchanged, and a missing check is never turned into ALLOW by the provider.
   - OSV request fails or times out: the thrown error is caught by the existing `try/catch` in `collect`, which returns `[]`.

6. **Unchanged paths**: `collectOffline`, `evaluateOsv`, `advisoryIds`, `osvFixturePath`, `createOsvProvider` and `osvProvider` keep their current code. `collect` still wraps everything in `try/catch` and returns `[]` on error. The provider still emits only `osv.malware` and `osv.vulnerability`. Registry data is used only to pick a version and never produces a signal (registry signals belong to the `registry` organ).

7. **Documentation (required)**: add a short code comment above `resolveLatestVersion` stating the range limit (ranges use the latest version, not the highest matching version) and why (one extra GET, no semver resolution). Also add an entry to `docs/decisions.md` recording the same limit and its reason. `docs/decisions.md` is a required deliverable and the only file outside `osv.ts` and its tests that changes.

**Security notes**: the registry body is parsed as JSON data only and only a version string is read from it. Nothing from the package is installed, imported or executed. The version string goes into the OSV body through `JSON.stringify`, so no interpolation into a shell or query. The registry URL is built from `normalizedName` with encoding, and the host is fixed.

## Testing Strategy

### Validation Approach

Surface counterexamples on the unfixed code first, then verify the fix and preservation. All tests use Vitest, fast-check and an injected `fetchImpl`. No test calls the real network. Offline tests use `demo/fixtures/osv/`. A routing fake `fetchImpl` answers by URL: the registry URL returns the generated registry body, `https://api.osv.dev/v1/query` records the body and returns a generated OSV response.

### Exploratory Bug Condition Checking

**Goal**: Show on unfixed code that the OSV body lacks `version` when the ref has none, and confirm the root cause (`buildQuery` only reads `isExactVersion`).

**Test Plan**: Add the tests below to `osv.test.ts` and run them against the current `osv.ts`.

**Test Cases**:
1. **axios no version**: fake registry `dist-tags.latest = "1.7.9"`, fake OSV returns `MAL-2026-2307` only when no `version` is sent. Assert the OSV body has `version: "1.7.9"` and no signal is emitted (fails on unfixed code).
2. **npm dist-tag**: ref `axios@next` with `dist-tags.next` set. Assert the body has that version (fails on unfixed code).
3. **PyPI no version**: registry `info.version = "2.31.0"`. Assert the body has `version: "2.31.0"` (fails on unfixed code).
4. **Range**: `^1.2.0` yields the latest version (fails on unfixed code).
5. **Existing test update**: the current test `omits the version key for ... range/no version` captures exactly one call and expects no `version`. It encodes the buggy behavior for the case where the registry resolves. It is changed so the fake registry fails (fallback case), which keeps its meaning under Property 3. This is the only existing test whose expectations change.

**Expected Counterexamples**:
- The OSV body has no `version` key although the registry would give one.
- Cause: `buildQuery` ignores registry data.

### Fix Checking

**Goal**: For all inputs where C holds, the OSV body carries the resolved version.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := collect_fixed(input.ref, input.ctx)
  ASSERT osvRequestBody(result).version = latestVersion(input.ref, input.registry)
END FOR
```

### Preservation Checking

**Goal**: For all inputs outside C, behavior equals the original.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT collect_original(input) = collect_fixed(input)
END FOR
```

**Testing Approach**: Property-based testing, because exact versions, registry failures and OSV bodies have a large input space.

**Test Plan**: Observe the original behavior first (exact version in body, offline fixture signals, `MAL-` mapping), then keep those assertions after the fix.

**Test Cases**:
1. **Exact version**: for generated exact versions (npm semver, PyPI `==X`, `===X`, bare), the body has V and the fake fetch saw no registry URL (Property 2).
2. **Offline**: with `offline: true` and a `fetchImpl` that counts calls, the count is 0 for generated refs, and existing fixture tests for `demo-malware-lib`, `demo-vulnerable-lib`, `demo-healthy-lib` still pass (Property 4).
3. **Signal mapping**: generated id lists drive `MAL-` and non-`MAL-` mapping (Property 7).

### Unit Tests

- `resolveLatestVersion`: npm latest, dist-tag present, dist-tag absent falls back to latest, range falls back to latest, missing `dist-tags`, empty strings, wrong types, `null`; PyPI `info.version`, missing `info`.
- URLs: `axios` gives `https://registry.npmjs.org/axios`; `@scope/pkg` gives `https://registry.npmjs.org/@scope%2Fpkg`; PyPI `requests` gives `https://pypi.org/pypi/requests/json`; a normalized PyPI name such as `my-pkg` is used as given in `normalizedName`.
- Fallback: registry 404, 500, rejected fetch, abort error, non-JSON body, and body with no latest each lead to an OSV body without `version` and a result that matches the unversioned OSV response.
- `remainingMs`: examples for `deadline > nowMs`, equal, and `deadline < nowMs` (returns 0, never negative).
- Budget (single example test): a fake registry whose promise resolves only when its `AbortSignal` is aborted. Assert that OSV is not called and the result is `[]`.
- Axios regression: registry latest `1.7.9`, OSV returns `[]` for that version, no signal.
- Request headers: both requests carry the `User-Agent` from `createSession`.

### Property-Based Tests

(in `osv.property.test.ts`, fast-check)

- P1: arbitrary ref without an exact version, arbitrary version string L placed in a generated registry body, assert the OSV body `version = L`.
- P2: arbitrary exact version, assert the body version and zero registry calls.
- P3: arbitrary failure mode (reject, status in 300..599, junk body, body without a latest), assert no `version` key and no throw.
- P4: arbitrary ref with `offline: true`, assert zero fetch calls.
- P5: arbitrary JSON (`fc.anything()`, `fc.jsonValue()`) for the helper, assert string-or-undefined, no throw, and idempotence.
- P6: arbitrary `dist-tags` map and tag, assert tag selection and the `latest` fallback.
- P7: arbitrary advisory id lists, assert the MAL/other mapping, `organ = "osv"`, non-empty evidence.
- P8: arbitrary integers for `deadline`, `nowMs`, start, `timeoutMs` and registry duration, applied to the pure `remainingMs` only. Assert the result is never negative and that `elapsed + OSV budget <= timeoutMs` as stated in Property 8. No real timers, no `Date.now()` and no fake timers in property tests.

### Integration Tests

- Full online flow with a routing fake `fetchImpl`: registry GET, then OSV POST, with the resolved version in the body and the mapped signal returned.
- Provider used through `check` with the existing test harness (no change to `check.ts`), asserted at signal level only, with no assertion on the verdict (the full Judge is not merged on main yet, so a verdict assertion such as "no CURSED" could pass for the wrong reason). For axios with registry latest `1.7.9` and OSV returning `[]` for that version, the result contains no `osv.*` signal. A registry outage leaves today's behavior (OSV queried without a version).
- Existing offline demo tests still pass unchanged.
- Done criteria: `pnpm test` and `pnpm lint` pass, and `docs/decisions.md` contains the range-limit entry.
