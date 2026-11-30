# Implementation Plan: S3a Check

## Overview

TypeScript (strict, Node 20+). Add Judge rule 5 first, then `check()` in core, then the snooper fixture, the `phantom check` CLI command and `demo:build`. A task is done only when `pnpm test` and `pnpm lint` pass.

## Tasks

- [x] 1. Judge rule 5: registry unreachable
  - [x] 1.1 Implement rule 5 in `packages/core/src/judge.ts`
    - A `net.unreachable` signal with organ `registry` gives REVIEW + FOG, a headline of at most 80 characters and at least one plain-English reason.
    - Apply it after rule 1, so `registry.not_found` plus `net.unreachable` still gives BLOCK + GHOST.
    - Do not change `types.ts`.
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 1.2 Write unit tests for rule 5 in `packages/core/test/judge.test.ts`
    - Unreachable alone gives REVIEW/FOG, headline length at most 80, at least one reason.
    - Unreachable plus `registry.not_found` gives BLOCK/GHOST.
    - A `net.unreachable` signal from a non-registry organ does not trigger rule 5.
    - _Requirements: 5.1, 5.2, 5.3_

- [x] 2. Implement `check()` in core
  - [x] 2.1 Create `packages/core/src/check.ts` and export it from `packages/core/src/index.ts`
    - `check(ref, ctx, options?)` and `CheckOptions`, default Provider_List in contract order, `options.providers` override.
    - Per-provider deadline of `2 * ctx.timeoutMs`, timer cleared in `finally`, non-array results coerced to `[]`.
    - A registry-organ provider that rejects or times out contributes one strong `net.unreachable` signal with evidence.
    - Concatenate signals in list order, return `judge(...)` unmodified, outer `try/catch` falls back to `judge(ref, [], ctx)`.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8_

  - [x] 2.2 Write unit tests in `packages/core/test/check.test.ts`
    - Default list order, `options.providers` override (including empty), registry fallback with evidence, non-registry failure gives no signal, import from `index.ts`.
    - _Requirements: 1.1, 1.4, 1.5, 1.6, 1.8_

  - [x] 2.3 Write property test for never throwing
    - File `packages/core/test/check.property.test.ts`, fake providers (resolve, reject, hang) with `vi.useFakeTimers()`, at least 100 runs.
    - **Property 1: Check never throws**
    - **Validates: Requirements 1.5, 1.6, 1.7**

  - [x] 2.4 Write property test for signal order
    - **Property 2: Signals are the providers' signals, concatenated in order**
    - **Validates: Requirements 1.1, 1.2, 1.4, 1.5, 1.6**

  - [x] 2.5 Write property test for registry failure
    - **Property 3: Registry failure is never ALLOW**
    - **Validates: Requirements 1.6, 5.1, 5.3**

  - [x] 2.6 Write property test for verdict fidelity
    - **Property 4: Verdict carries the input package unchanged**
    - **Validates: Requirements 1.3**

  - [x] 2.7 Write property test for timer cleanup
    - Assert `vi.getTimerCount() === 0` after `check` resolves.
    - **Property 5: No timer remains pending after check resolves**
    - **Validates: Requirements 1.5, 1.6**

- [x] 3. Snooper registry fixture
  - [x] 3.1 Create `demo/fixtures/registry/npm__demo-snooper-lib.json` and a test
    - Copy the structure of `npm__demo-possessed-lib.json`: created 2026-11-25, `weeklyDownloads` 8, no `scripts`, no code.
    - Test in `packages/core/test/` that `registryProvider` in offline mode emits `registry.young` and `registry.low_downloads` for it.
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

- [ ] 4. Checkpoint - Ensure all tests pass
  - Ensure `pnpm test` and `pnpm lint` pass, ask the user if questions arise.

- [x] 5. CLI `phantom check`
  - [x] 5.1 Implement the command in `packages/cli/src/index.ts`
    - Pure `parseCheckArgs`, `buildCheckRef` (`splitNameAndVersion` + `normalize`, source "cli"), `formatHookMessage(verdict, color)` (at most 5 lines, `NO_COLOR` aware), `exitCodeFor`.
    - Flags `--json`, `--demo`, `--fixtures`, `--now`; `--fixtures` wins over `--demo`.
    - Set `process.exitCode` (0/1/2), usage errors print one line on stderr with exit code 3, keep `seance` working.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9_

  - [x] 5.2 Write unit tests in `packages/cli/test/check.test.ts`
    - One example per branch: `--json`, hook message with and without `NO_COLOR`, `--demo`, `--fixtures` precedence, `--now`, exit codes 0/1/2, each exit-3 error, `seance` unaffected.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9_

- [x] 6. Demo verdict build
  - [x] 6.1 Implement `buildDemoVerdicts` in `packages/cli/src/demoBuild.ts` and add scripts
    - Process only `^(npm|pypi)__(.+)\.json$` files in `demo/fixtures/registry`, source "web", offline, now `2026-11-30T00:00:00Z`, write `demo/verdicts/<ecosystem>__<name>.json`.
    - Resolve the repo root from the file location. Add `demo:build` to `packages/cli/package.json` and the root `package.json`, and do not call it from `test`, `lint` or `demo`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

  - [x] 6.2 Write tests in `packages/cli/test/demoBuild.test.ts`
    - Temp copy of 2 or 3 fixtures plus one unprefixed file: expected outputs written, unprefixed file skipped, root `test`/`lint`/`demo` scripts do not reference `demo:build`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [ ] 7. Final checkpoint - Ensure all tests pass
  - Ensure `pnpm test` and `pnpm lint` pass, ask the user if questions arise.

## Notes

- Property and unit tests are required here (not marked optional) because the team rules require them for a task to be done.
- Judge rule 5 (task 1) must land before any `check()` property test, since Properties 3 relies on it.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "3.1"] },
    { "id": 3, "tasks": ["2.2", "2.3"] },
    { "id": 4, "tasks": ["2.4"] },
    { "id": 5, "tasks": ["2.5"] },
    { "id": 6, "tasks": ["2.6"] },
    { "id": 7, "tasks": ["2.7"] },
    { "id": 8, "tasks": ["4"] },
    { "id": 9, "tasks": ["5.1", "6.1"] },
    { "id": 10, "tasks": ["5.2", "6.2"] },
    { "id": 11, "tasks": ["7"] }
  ]
}
```
