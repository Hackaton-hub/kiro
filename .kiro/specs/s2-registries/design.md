# Design Document: s2-registries

## Overview

Two `SignalProvider`s in `packages/core/src/providers/`: `registryProvider` (organ `registry`) and `osvProvider` (organ `osv`). They only emit signals. The Judge decides the verdict. `types.ts` is unchanged. Packages are never installed, imported or executed: only registry metadata and advisories are read.

Design decisions:
- One shared `http.ts` for all requests (timeout, User-Agent, per-call cache). This keeps limits identical for both providers.
- Online and offline share one parsing path. Only the "fetch raw response" step differs. This guarantees that fixtures behave like live responses.
- Fail-safe: any failure becomes `net.unreachable` (registry) or `[]` (osv). A failure is never `registry.not_found` and never a favourable signal.

## Architecture

```mermaid
flowchart LR
  Judge --> R[registryProvider]
  Judge --> O[osvProvider]
  R --> S[source: live or fixture]
  O --> S
  S -->|online| H[http.ts: fetch + timeout + UA + cache]
  S -->|offline| F[fixturesDir/registry|osv/eco__encoded.json]
  R --> P1[pure rules: exists, version, young, downloads]
  O --> P2[pure rules: MAL- vs other]
```

## Components and Interfaces

`http.ts`
```ts
export interface HttpResult { status: number; body: unknown }
export interface HttpSession {
  getJson(url: string, init?: { method?: "POST"; body?: string }): Promise<HttpResult>;
}
// New session per collect() call. The fetch implementation is passed in by the provider
// (see the factories below); the Http_Client never reads a global on its own.
export function createSession(ctx: CheckContext, fetchImpl: typeof fetch): HttpSession;
```
- Aborts with `AbortSignal.timeout(ctx.timeoutMs)`. Sends `User-Agent: phantom-imports/<version> (+repo URL)`.
- Cache: `Map<string, Promise<HttpResult>>` keyed by `method + url + body`, local to the session. No module-level state.
- Throws on network error or timeout. Providers catch it.

`registry.ts`
```ts
// Factory used by tests to inject a fake fetch. The SignalProvider contract is unchanged.
export function createRegistryProvider(options?: { fetchImpl?: typeof fetch }): SignalProvider;
// Default instance, equivalent to createRegistryProvider() (uses globalThis.fetch).
export const registryProvider: SignalProvider; // organ "registry"
export function registryFixturePath(dir: string, ref: PackageRef): string; // <dir>/registry/<eco>__<encodeURIComponent(normalizedName)>.json
// Pure rules over a parsed response:
export function evaluateRegistry(ref, resp: { status: number; body: unknown; weeklyDownloads?: number }, now: Date, source: string): Signal[];
export function isExactVersion(ecosystem: Ecosystem, version?: string): string | undefined; // returns the bare version or undefined for ranges (PyPI: bare version, `==X`, `===X`; wildcards and comma lists are ranges)
```
Flow of `collect` (wrapped in try/catch, always returns an array):
1. Offline: if `fixturesDir` is undefined or the file is missing or unreadable, return `[net.unreachable]`. Else read `{ status, weeklyDownloads, body }`.
2. Online: GET `registry.npmjs.org/<npm-name>` (npm) or `pypi.org/pypi/<name>/json` (PyPI). For npm, the `/` of a scoped name is encoded as `%2F` (e.g. `registry.npmjs.org/@types%2Fnode`), so `<npm-name>` is the normalized name with `/` replaced by `%2F`. For npm, also GET `api.npmjs.org/downloads/point/last-week/<npm-name>` with the same encoding. A failed downloads call only drops `low_downloads`.
3. Status 404 gives `[registry.not_found]` (decisive). Status other than 200 or an unreadable body gives `[net.unreachable]` (strong).
4. Status 200: apply the pure rules: `version_missing` (exact version only, strong), `young` (Creation_Date later than `now - 30 days`, weak), `low_downloads` (npm only, `< 100`, weak).

`osv.ts`
```ts
// Factory used by tests to inject a fake fetch. The SignalProvider contract is unchanged.
export function createOsvProvider(options?: { fetchImpl?: typeof fetch }): SignalProvider;
// Default instance, equivalent to createOsvProvider() (uses globalThis.fetch).
export const osvProvider: SignalProvider; // organ "osv"
export function osvFixturePath(dir: string, ref: PackageRef): string; // <dir>/osv/<eco>__<encoded>.json
export function evaluateOsv(ref, body: unknown, now: Date, source: string): Signal[];
```
Online: POST `https://api.osv.dev/v1/query` with `{ package: { name, ecosystem }, version? }` (`ecosystem` is `npm` or `PyPI`). `version` is set only when `isExactVersion(ref.ecosystem, ref.version)` returns a bare version (e.g. `2.31` for `2.31`, `==2.31` or `===2.31`, operator stripped). For a range or an absent version, the query contains no `version` key. Any `MAL-` advisory gives one `osv.malware` (decisive). Other advisories give one `osv.vulnerability` (strong). Any failure gives `[]`. Offline reads the Osv_Fixture with the same rules.

Evidence: every signal gets at least one item `{ label, value, source, observedAt: ctx.now.toISOString() }`. `source` is the request URL online and `fixtures:registry/<file>` or `fixtures:osv/<file>` offline (file basename only, never an absolute path).

## Data Models

```ts
type RegistryFixture = { status: number; weeklyDownloads?: number; body: unknown };
type OsvFixture = { status: number; body: { vulns?: { id: string; summary?: string }[] } };
```
Fixtures are harmless JSON for fictional packages. New files in `demo/fixtures/`: `registry/npm__demo-healthy-lib.json` (copy of `healthy.json`), `npm__demo-malware-lib.json`, `npm__demo-vulnerable-lib.json` (old, more than 100 downloads), one healthy and one ghost PyPI fixture, and two OSV fixtures (`MAL-` and non-`MAL-`). Existing fixtures are not modified.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties bridge human-readable requirements and machine-verifiable guarantees.*

### Property 1: Never throws, always returns an array

For any `PackageRef`, any `CheckContext` (online or offline, any `timeoutMs`), and any fetch behavior (success with arbitrary JSON, garbage, any status, rejection, timeout) or fixture content (valid, corrupt, missing), `registryProvider.collect` and `osvProvider.collect` resolve to an array.

**Validates: Requirements 3.2, 4.6**

### Property 2: Failures are never favourable and never `registry.not_found`

For any `PackageRef` and any failure (network error, timeout, status other than 200 and 404, unreadable body, missing or unreadable fixture, undefined `fixturesDir` offline), `registryProvider` returns exactly one signal `net.unreachable` (strength `strong`), no `registry.not_found`, and no other signal. `osvProvider` returns `[]`.

**Validates: Requirements 3.1, 3.3, 4.5, 7.4, 7.5, 7.6**

### Property 3: Every signal has Evidence

For any `PackageRef` and any response or fixture, every signal emitted by either provider has at least one Evidence item, with `observedAt` equal to `ctx.now.toISOString()` and a non-empty `source`.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 4: Offline mode makes no network call

For any `PackageRef` and any fixtures directory state (present, missing, corrupt, undefined), when `ctx.offline` is true, the injected fetch function is never called by either provider.

**Validates: Requirements 7.1**

### Property 5: Organ and id restriction

For any `PackageRef` and any response, `registryProvider` emits only ids in `registry.not_found`, `registry.version_missing`, `registry.young`, `registry.low_downloads`, `net.unreachable` with `organ` `registry`. `osvProvider` emits only `osv.malware` or `osv.vulnerability` with `organ` `osv`.

**Validates: Requirements 1.1, 4.1**

### Property 6: Young only within 30 days

For any creation date and any `ctx.now`, `registry.young` is emitted if and only if the date is valid and later than `now - 30 days`. A missing or invalid date never produces it.

**Validates: Requirements 2.1, 2.2**

### Property 7: Low downloads only for npm below 100

For any ecosystem and any weekly downloads value, `registry.low_downloads` is emitted if and only if the ecosystem is `npm`, the value is a readable number, and it is below 100.

**Validates: Requirements 2.3, 2.4, 2.5**

### Property 8: Offline Evidence source and fixture naming

For any `PackageRef` (including scoped names containing `/`), the offline provider reads the file named `<ecosystem>__<encodeURIComponent(normalizedName)>.json`, and every Evidence `source` equals `fixtures:registry/<file>` or `fixtures:osv/<file>` and contains no absolute path.

**Validates: Requirements 5.4, 7.2, 7.3**

### Property 9: OSV advisory mapping

For any list of advisories, `osvProvider` emits `osv.malware` (decisive) if and only if some id starts with `MAL-`, and `osv.vulnerability` (strong) if and only if some id does not.

**Validates: Requirements 4.2, 4.3**

### Property 10: Exact versions only

For any version string, `registry.version_missing` is emitted only when the version is an Exact_Version (npm without operator, PyPI bare version, `==X` or `===X`) that is absent from the registry response. Ranges never produce it.

**Validates: Requirements 1.3, 1.4**

### Property 11: OSV version never contains an operator

For any `PackageRef` and any `version` string (absent, bare, ranges, and PyPI bare versions, `==X` or `===X`), the OSV request body captured by a fake fetch passed to `createOsvProvider({ fetchImpl })` either has no `version` key or has a `version` that contains no operator characters (`=`, `<`, `>`, `~`, `^`, `!`) and equals the bare version returned by `isExactVersion`. A range or absent version never produces a `version` key.

**Validates: Requirements 4.4, 4.7**

## Error Handling

- Every `collect` body is wrapped in try/catch. Errors map to `net.unreachable` (registry) or `[]` (osv).
- Timeout, network error, status other than 200/404 and malformed JSON are all treated as unverifiable. Only a real 404 produces `registry.not_found`.
- A failed npm downloads call drops only `low_downloads`.
- Offline with a missing fixture or no `fixturesDir` is a failure, never an empty "safe" result.

## Testing Strategy

- Vitest + fast-check. Each property is one fast-check test with at least 100 runs, tagged `Feature: s2-registries, Property N: <title>`.
- No real network. Online paths use a fake `fetch` injected through `createRegistryProvider({ fetchImpl })` and `createOsvProvider({ fetchImpl })`; property tests always use these factories, never the default instances. Offline paths read `demo/fixtures` or a temporary fixtures directory created for the test.
- Unit tests (examples): 404 gives `not_found` decisive; npm and PyPI URLs, including the `%2F` encoding of scoped npm names (`registry.npmjs.org/@types%2Fnode`); OSV query contains the bare `version` for an Exact_Version (`2.31`, `==2.31` and `===2.31` give `2.31`) and no `version` for a range or no version; timeout aborts; `User-Agent` header present; same URL twice in one `collect` makes one request; two `collect` calls share no cache; demo fixtures load and give the expected signals (healthy fixtures give no signal for the malware and vulnerable demos).
- Smoke test: required fixture files exist, existing fixtures are unchanged, and fixtures contain no executable code.
- Done when `pnpm test` and `pnpm lint` pass.
