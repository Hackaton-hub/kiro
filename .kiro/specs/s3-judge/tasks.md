# Implementation Plan: S3 Judge

## Overview

Language: TypeScript (strict, Node 20+, pnpm). Data files come first, then the name provider, the Judge, the hook formatter and the demo agreement test. `types.ts` and `check.ts` are not touched. Every task is done only when `pnpm test` and `pnpm lint` pass. No task runs `demo:build` or the API build.

## Tasks

- [x] 1. Reference data
  - [x] 1.1 Create the three data files
    - Add `data/popular-npm.json` (about 200 real, normalized npm names) and `data/popular-pypi.json` (about 100 real, normalized PyPI names).
    - Add `data/known-confusions.json` with the one npm entry of the product brief, keyed by `sha256(ecosystem + ":" + normalizedName)` in lowercase hex. Compute the hash with a one-off script that is not committed.
    - Never write the plaintext confused name in `data/`, `packages/`, `.kiro/specs/s3-judge/` or any commit.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

  - [x] 1.2 Write `packages/core/test/data.test.ts`
    - Check the shape and size of the three files and that popular lists are normalized.
    - Scan `data/`, `packages/` and `.kiro/specs/s3-judge/` for the confused name by hashing each token. The test never contains the name.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

- [x] 2. Name provider
  - [x] 2.1 Implement `packages/core/src/providers/name.ts`
    - Export `createNameProvider(data: unknown)` and the default `nameProvider`, with `parseNameData` shape validation and `levenshtein(a, b, max)`.
    - Static imports of the three JSON files. No `fs`, `readFile`, `readFileSync` or `node:fs` in the file.
    - Order: popular name returns `[]`, then confusion hash, then edit distance (1 at 4+ characters, 2 at 8+ characters). Emit `name.lookalike`, `strong`, with a `suggested alternative` Evidence.
    - Ignore `ctx.offline`, make no network call, never throw.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_

  - [x] 2.2 Write `packages/core/test/name.test.ts`
    - Cases: confusion hit (fictional name hashed in the test), distance 1 at 4 characters, no flag at 3, distance 2 at 8, no flag at 7, popular name returns `[]`, same result for `ctx.offline` true and false.
    - Static source test: read `packages/core/src/providers/name.ts` as text and assert it contains none of `fs`, `readFile`, `readFileSync` and no import from `fs` or `node:fs`.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.6, 5.9, 6.5_

  - [x] 2.3 Write property test for popular names
    - **Property 9: Popular names are never flagged**
    - **Validates: Requirements 5.4, 5.10**

  - [x] 2.4 Write property test for lookalike signals
    - **Property 10: Lookalike signals are well formed**
    - **Validates: Requirements 5.2, 5.3, 5.6**

  - [x] 2.5 Write property test for malformed data
    - **Property 11: Malformed data gives an empty list**
    - **Validates: Requirements 5.5**

- [x] 3. Judge policy 0.3.0
  - [x] 3.1 Rewrite `packages/core/src/judge.ts`
    - Export `POLICY_VERSION = '0.3.0'`. Add the ordered `RULES` table from `docs/judge-rules.md`, with `{ecosystem}` replaced in headlines (80 characters max).
    - Add `reasons()` (deciding signals first, then decisive, strong, weak, deduplicated, 1 to 3, `MAL-` ids for rule 2, fixed sentence for blank summaries), `suggestion()` (name over medium, unset if equal to `normalizedName` or ALLOW) and `seams()` (one per organ, provider order).
    - Wrap the body in `try/catch` and return REVIEW / FOG on error. Never throw, never ALLOW on error.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 4.1, 4.2, 4.3_

  - [x] 3.2 Write `packages/core/test/judge.test.ts`
    - One example per Rule_Table row (1 to 10, 9b, and `eye.network` alone), rule 2 reason from `MAL-` ids, reason strength order, name over medium suggestion, seam worlds table.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 1.1, 1.2, 1.4, 2.2, 2.3, 3.1, 3.2, 4.1_

  - [x] 3.3 Write property test for monotonicity
    - Create `packages/core/test/judge.property.test.ts` with `arbSignals` and `arbRef` (fictional names).
    - **Property 1: Monotonicity (I1)**
    - **Validates: Requirements 1.1, 7.1**

  - [x] 3.4 Write property test for fog
    - **Property 2: Fog is never ALLOW (I2)**
    - **Validates: Requirements 1.1, 7.1**

  - [x] 3.5 Write property test for the Medium
    - **Property 3: Medium under control (I3)**
    - **Validates: Requirements 1.1, 7.1**

  - [x] 3.6 Write property test for suggestions
    - **Property 4: Honest suggestion (I4)**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 7.1**

  - [x] 3.7 Write property test for reasons
    - **Property 5: Reasons for every non-ALLOW verdict (I8)**
    - **Validates: Requirements 1.2, 1.3, 2.1, 2.4, 7.1**

  - [x] 3.8 Write property test for decisive signals
    - **Property 6: A decisive signal never gives ALLOW**
    - **Validates: Requirements 1.1, 7.1**

  - [x] 3.9 Write property test for seams
    - **Property 7: Seams match the organs that spoke**
    - **Validates: Requirements 4.1, 4.2, 4.3**

  - [x] 3.10 Write property test for totality
    - **Property 8: The Judge is total**
    - **Validates: Requirements 1.4, 1.5**

- [x] 4. Hook message suggestion lines
  - [x] 4.1 Update `formatHookMessage` in `packages/cli/src/index.ts`
    - Suggestion line becomes `Did you mean: <name>?` (no space before `?`), using the cleaned `verdict.suggestion.name`.
    - For BLOCK, add `Fix: replace <package> with <name>, then retry.` directly after it. For REVIEW keep the allowlist sentence.
    - Without a suggestion, output stays as it is today. Keep the `slice(0, 5)` cap.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

  - [x] 4.2 Update and extend `packages/cli/test/check.test.ts`
    - Change the existing expectation `'Did you mean: jscodeshift ?'` to `'Did you mean: jscodeshift?'`.
    - Add: for BLOCK the Fix line follows the suggestion line; for REVIEW with a suggestion there is a `Did you mean` line and no Fix line; no suggestion gives no `Did you mean` line; output never exceeds 5 lines.
    - Done when `pnpm test` and `pnpm lint` pass.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

- [ ] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Demo agreement test
  - Create `packages/core/test/demoAgreement.test.ts`. For each of the 4 files in `demo/verdicts/` (`npm__demo-ghost-lib`, `npm__demo-healthy-lib`, `npm__demo-possessed-lib`, `npm__demo-snooper-lib`), read it with `readFile`, build the `PackageRef` from its `package` field, and run `check` with `{ now: new Date('2026-11-30T00:00:00Z'), offline: true, timeoutMs: 4000, fixturesDir: 'demo/fixtures' }` and the default providers.
  - Assert `action` and `diagnosis` equal the file values. Do not compare headline or reasons.
  - Only read the verdict files. Never write them, never run `demo:build`, never run the API build.
  - Done when `pnpm test` and `pnpm lint` pass.
  - _Requirements: 7.2, 7.3_

- [x] 7. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- The static `name.ts` test (2.2), the hook formatter tests (4.2) and the demo agreement test (6) are required.
- Property tests use fast-check with at least 100 runs and a `// Feature: s3-judge, Property N: <title>` comment.
- Tests use fictional package names and never call the network.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3.1", "4.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.2", "4.2"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.3"] },
    { "id": 3, "tasks": ["2.4", "3.4"] },
    { "id": 4, "tasks": ["2.5", "3.5"] },
    { "id": 5, "tasks": ["3.6"] },
    { "id": 6, "tasks": ["3.7"] },
    { "id": 7, "tasks": ["3.8"] },
    { "id": 8, "tasks": ["3.9"] },
    { "id": 9, "tasks": ["3.10"] },
    { "id": 10, "tasks": ["5"] },
    { "id": 11, "tasks": ["6"] },
    { "id": 12, "tasks": ["7"] }
  ]
}
```
