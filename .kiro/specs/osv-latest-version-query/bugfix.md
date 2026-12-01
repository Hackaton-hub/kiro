# Bugfix Requirements Document

## Introduction

When a package reference has no exact version, the OSV provider queries OSV without a version. OSV then returns every historical advisory for the package. An advisory that only affects an old release makes the current release look unsafe. Example: `phantom check npm axios` (online, no `--demo`) reports `MAL-2026-2307`, which only affects an old axios version, so the current latest axios is wrongly flagged as malware.

The fix is limited to the OSV provider (`packages/core/src/providers/osv.ts`) and its tests. `judge.ts`, `check.ts`, `registry.ts` and `types.ts` are not modified.

Known limit (documented, not fixed here): for a version range such as `^1.2.0`, the provider uses the latest published version, not the highest version that matches the range.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the ref has no exact version (`isExactVersion` returns none, e.g. no version, a range, or a tag) and the provider runs online THEN the system sends the OSV query without a `version` field, so OSV returns advisories for all versions of the package.

1.2 WHEN OSV returns an advisory that only affects an old version (e.g. `MAL-2026-2307` for axios) and the ref has no exact version THEN the system emits `osv.malware` (decisive) or `osv.vulnerability` (strong) for the current latest version, which is wrongly flagged.

### Expected Behavior (Correct)

2.1 WHEN the ref has no exact version and the provider runs online THEN the system SHALL read the latest published version from the registry (npm: `dist-tags.latest`, PyPI: `info.version`) and SHALL query OSV with that version. The npm registry URL is `https://registry.npmjs.org/<name>`, with scoped names encoded as `@scope%2Fname`. The PyPI URL is `https://pypi.org/pypi/<normalized-name>/json`.

2.2 WHEN the latest version is looked up THEN the system SHALL use the shared HTTP helpers (`createSession`: User-Agent, timeout handling) for the registry call. Sharing the cache with the registry provider is out of scope (it would require changing `check.ts`), and one extra GET is acceptable.

2.3 WHEN the registry call fails, times out, returns a non-200 status, or has no latest version THEN the system SHALL keep the current behavior and query OSV without a version.

2.4 WHEN the ref has no exact version and a latest version is found THEN the system SHALL send that version in the OSV query and SHALL map OSV's response as-is. The provider SHALL NOT filter advisories by affected ranges itself (OSV does the filtering).

2.5 WHEN the ref has a range (e.g. `^1.2.0`) THEN the system SHALL query OSV with the latest published version, not the highest version matching the range (known limit, to be documented with the fix).

2.6 WHEN the provider runs the registry lookup and the OSV query THEN the system SHALL share a single time budget of `ctx.timeoutMs` between them, so the provider never exceeds the deadline set by `check`.

2.7 WHEN the npm ref is a dist-tag (e.g. `axios@next`) and `dist-tags[tag]` exists THEN the system SHALL use that version; otherwise it SHALL use `dist-tags.latest`.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the ref has an exact version THEN the system SHALL CONTINUE TO send that version to OSV as-is, with no registry lookup.

3.2 WHEN `ctx.offline` is true (demo or fixtures mode) THEN the system SHALL CONTINUE TO read only from `ctx.fixturesDir` and make no outgoing network call, including no registry lookup.

3.3 WHEN OSV fails (network error, timeout, non-200 status, malformed body) THEN the system SHALL CONTINUE TO return an empty list and never throw, so the provider never emits a favourable signal on error.

3.4 WHEN OSV returns an advisory whose id starts with `MAL-` THEN the system SHALL CONTINUE TO emit `osv.malware` with strength `decisive`.

3.5 WHEN OSV returns an advisory whose id does not start with `MAL-` THEN the system SHALL CONTINUE TO emit `osv.vulnerability` with strength `strong`.

3.6 WHEN the provider emits signals THEN the system SHALL CONTINUE TO emit only `osv.*` signal IDs, each with at least one `Evidence` item, and SHALL CONTINUE TO respect `ctx.timeoutMs`.

3.7 WHEN tests exercise the provider THEN they SHALL CONTINUE TO use fixtures or an injected `fetchImpl` and never call the real network.
