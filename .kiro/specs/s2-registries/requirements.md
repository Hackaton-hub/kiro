# Requirements Document

## Introduction

This feature adds two signal providers to `packages/core`. `registryProvider` checks whether a package exists on npm or PyPI and how healthy its registry record looks. `osvProvider` looks up known advisories on OSV. Both return signals only. The Judge decides the verdict. `packages/core/src/types.ts` stays unchanged. Neither provider installs, imports or executes the package.

## Glossary

- **Registry_Provider**: `registryProvider`, the `SignalProvider` for the `registry` organ, in `packages/core/src/providers/registry.ts`.
- **Osv_Provider**: `osvProvider`, the `SignalProvider` for the `osv` organ, in `packages/core/src/providers/osv.ts`.
- **Http_Client**: The shared module `packages/core/src/providers/http.ts` that performs every HTTP request of both providers.
- **Package_Ref**: The `PackageRef` object passed to `collect`.
- **Check_Context**: The `CheckContext` object passed to `collect`.
- **Registry_Fixture**: A file `<ctx.fixturesDir>/registry/<ecosystem>__<encoded>.json` with the format `{ status, weeklyDownloads, body }`, where `body` is the raw registry response.
- **Osv_Fixture**: A file `<ctx.fixturesDir>/osv/<ecosystem>__<encoded>.json` with the format `{ status, body }`.
- **Encoded_Name**: `encodeURIComponent(ref.normalizedName)`, so that `/` in scoped names becomes `%2F`.
- **Creation_Date**: For npm, `time.created` of the registry response. For PyPI, the earliest `upload_time_iso_8601` among all release files.
- **Weekly_Downloads**: The `downloads` value of the npm weekly downloads API response, or `weeklyDownloads` of a Registry_Fixture.
- **Exact_Version**: An npm version without operator (e.g. `18.2.0`), or a PyPI version that is either a bare version without operator (e.g. `2.31`) or of the form `==X` or `===X`, designating version X (the parser keeps the operator in `ref.version`). Any other operator (`>=`, `~=`, `!=`, `<`, `>`, `^`, `~` ...), a wildcard (`==1.*`) or a comma list denotes a range and is not checked.
- **Young_Threshold**: 30 days before `ctx.now`.
- **Low_Downloads_Threshold**: 100 downloads per week.

## Requirements

### Requirement 1: Registry existence signals

**User Story:** As a developer using an AI agent, I want to know when a package or version does not exist, so that I never install a ghost.

#### Acceptance Criteria

1. THE Registry_Provider SHALL emit only signals with `id` in `registry.not_found`, `registry.version_missing`, `registry.young`, `registry.low_downloads` or `net.unreachable`, and with `organ` equal to `registry`.
2. WHEN the registry responds with status 404 for the package, THE Registry_Provider SHALL return exactly one signal `registry.not_found` with strength `decisive`.
3. WHEN the registry responds with status 200 and `ref.version` is an Exact_Version absent from the registry response, THE Registry_Provider SHALL emit `registry.version_missing` with strength `strong`.
4. WHEN `ref.version` is absent or is not an Exact_Version (a range), THE Registry_Provider SHALL emit no `registry.version_missing` signal.
5. WHEN `ref.ecosystem` is `npm`, THE Registry_Provider SHALL query `registry.npmjs.org` for the package and `api.npmjs.org` for the weekly downloads.
6. WHEN `ref.ecosystem` is `pypi`, THE Registry_Provider SHALL query the PyPI JSON API.

### Requirement 2: Registry health signals

**User Story:** As a developer, I want to be warned about very new or barely used packages, so that I can review them before installing.

#### Acceptance Criteria

1. WHEN the Creation_Date is later than the Young_Threshold, THE Registry_Provider SHALL emit `registry.young` with strength `weak`.
2. IF the Creation_Date is missing or is not a valid ISO 8601 timestamp, THEN THE Registry_Provider SHALL emit no `registry.young` signal.
3. WHEN `ref.ecosystem` is `npm` and Weekly_Downloads is below the Low_Downloads_Threshold, THE Registry_Provider SHALL emit `registry.low_downloads` with strength `weak`.
4. IF the weekly downloads call fails or returns an unreadable value, THEN THE Registry_Provider SHALL emit no `registry.low_downloads` signal.
5. WHEN `ref.ecosystem` is `pypi`, THE Registry_Provider SHALL emit no `registry.low_downloads` signal.

### Requirement 3: Registry failure handling

**User Story:** As a security-minded user, I want an unverifiable package never to look safe, so that a network failure cannot become an ALLOW.

#### Acceptance Criteria

1. IF a network error, a timeout, an unexpected HTTP status or an unreadable response occurs, THEN THE Registry_Provider SHALL return exactly one signal `net.unreachable` with strength `strong`.
2. IF `collect` encounters any error, THEN THE Registry_Provider SHALL return an array and SHALL NOT throw.
3. IF a failure occurs, THEN THE Registry_Provider SHALL NOT emit `registry.not_found`.

### Requirement 4: OSV advisory signals

**User Story:** As a developer, I want known malware and vulnerabilities flagged, so that I can avoid cursed packages.

#### Acceptance Criteria

1. THE Osv_Provider SHALL emit only signals with `id` in `osv.malware` or `osv.vulnerability`, and with `organ` equal to `osv`.
2. WHEN the OSV API at `api.osv.dev/v1/query` returns an advisory whose `id` starts with `MAL-`, THE Osv_Provider SHALL emit `osv.malware` with strength `decisive`.
3. WHEN the OSV API returns an advisory whose `id` does not start with `MAL-`, THE Osv_Provider SHALL emit `osv.vulnerability` with strength `strong`.
4. WHEN `ref.version` is an Exact_Version, THE Osv_Provider SHALL include its bare version, without operator (e.g. `2.31` for `2.31`, `==2.31` or `===2.31`), in the OSV query.
5. IF a network error, a timeout, an unexpected HTTP status or an unreadable response occurs, THEN THE Osv_Provider SHALL return an empty array.
6. IF `collect` encounters any error, THEN THE Osv_Provider SHALL return an array and SHALL NOT throw.
7. WHEN `ref.version` is absent or is a range (not an Exact_Version), THE Osv_Provider SHALL send an OSV query that contains no version.

### Requirement 5: Evidence

**User Story:** As a reader of a verdict, I want every signal to cite its proof, so that I can check it.

#### Acceptance Criteria

1. THE Registry_Provider SHALL attach at least one Evidence item to every signal.
2. THE Osv_Provider SHALL attach at least one Evidence item to every signal.
3. THE Registry_Provider and THE Osv_Provider SHALL set `observedAt` of every Evidence item to `ctx.now` in ISO 8601 format.
4. THE Registry_Provider and THE Osv_Provider SHALL set `source` of every Evidence item to the request URL when online. WHILE `ctx.offline` is true, THE Registry_Provider and THE Osv_Provider SHALL set `source` of every Evidence item to a path relative to the fixtures directory, in the form `fixtures:registry/<file>` or `fixtures:osv/<file>`, and never to an absolute machine path.

### Requirement 6: Shared HTTP behavior

**User Story:** As a maintainer, I want one HTTP module with consistent limits, so that both providers behave the same way toward external APIs.

#### Acceptance Criteria

1. THE Http_Client SHALL perform every HTTP request of the Registry_Provider and the Osv_Provider.
2. THE Http_Client SHALL abort a request after `ctx.timeoutMs` milliseconds.
3. THE Http_Client SHALL send an identifiable `User-Agent` header on every request.
4. WHEN the same URL and request body are requested twice within one `collect` call, THE Http_Client SHALL perform one network request and reuse the response.
5. THE Http_Client SHALL keep the cache scoped to one `collect` call, with no global state.

### Requirement 7: Offline mode

**User Story:** As a demo presenter, I want offline mode to read fixtures only, so that demos never touch the network.

#### Acceptance Criteria

1. WHILE `ctx.offline` is true, THE Registry_Provider and THE Osv_Provider SHALL perform no outgoing network call.
2. WHILE `ctx.offline` is true, THE Registry_Provider SHALL read the Registry_Fixture for the package under `ctx.fixturesDir` and apply the same rules as for a live response, using `weeklyDownloads` for npm downloads.
3. WHILE `ctx.offline` is true, THE Osv_Provider SHALL read the Osv_Fixture for the package under `ctx.fixturesDir` and apply the same rules as for a live response.
4. IF a Registry_Fixture is missing or unreadable, THEN THE Registry_Provider SHALL return exactly one signal `net.unreachable` and SHALL NOT emit `registry.not_found`.
5. IF an Osv_Fixture is missing or unreadable, THEN THE Osv_Provider SHALL return an empty array.
6. IF `ctx.offline` is true and `ctx.fixturesDir` is undefined, THEN THE Registry_Provider SHALL return `net.unreachable` and THE Osv_Provider SHALL return an empty array.

### Requirement 8: Demo fixtures

**User Story:** As a tester, I want harmless fixtures for both providers, so that tests and demos run without the network.

#### Acceptance Criteria

1. THE repository SHALL contain `demo/fixtures/registry/npm__demo-healthy-lib.json` as a copy of `demo/fixtures/registry/healthy.json`.
2. THE repository SHALL contain one healthy PyPI Registry_Fixture and one PyPI ghost Registry_Fixture under `demo/fixtures/registry/`.
3. THE repository SHALL contain one Osv_Fixture with a `MAL-` advisory and one Osv_Fixture with a non-`MAL-` advisory under `demo/fixtures/osv/`.
4. THE repository SHALL keep every existing fixture unchanged.
5. THE repository SHALL contain two healthy Registry_Fixtures named `npm__demo-malware-lib.json` and `npm__demo-vulnerable-lib.json` under `demo/fixtures/registry/`, each with a Creation_Date more than 30 days before the demo date and more than 100 Weekly_Downloads, so that the demo verdicts for the matching Osv_Fixtures do not fall into FOG.
6. THE fixtures SHALL describe fictional packages only and SHALL contain no executable code.
