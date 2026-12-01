# Implementation Plan: Phantom Gate

## Overview

Implementation language: TypeScript (strict, Node 20+, pnpm workspaces, Vitest + fast-check). All new code lives in `packages/cli/src` and `packages/cli/test`. The plan first extracts `formatHookMessage` into its own module, then builds the pure `runGate` core, then adds the thin `hook.ts` entry point, and finishes with tests and a full `pnpm test` / `pnpm lint` check.

Off limits: `packages/core/src/types.ts`, `judge.ts`, `check.ts`, `parser.ts`, and `.phantom/allowlist.json`. Tests never use the real network; they use injected stub verdicts or `demo/fixtures/`.

## Tasks

- [x] 1. Extract formatHookMessage into hookMessage.ts
  - [x] 1.1 Move the formatter and update index.ts
    - Create `packages/cli/src/hookMessage.ts` and move `formatHookMessage`, `clean`, `paint`, `evidenceLine`, `ACTION_STYLE`, `DIAGNOSIS_RGB` and `STRENGTH_RANK` from `packages/cli/src/index.ts` verbatim (no change to formatter behavior).
    - Import `Action`, `Diagnosis`, `Strength` and `Verdict` from `@phantom/core`; define no local contract types.
    - In `index.ts`, remove the formatter code, import `formatHookMessage` from `./hookMessage.js` for its own uses, and keep `export { formatHookMessage } from './hookMessage.js';` so existing imports resolve.
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [x] 1.2 Relocate formatter unit tests to hookMessage.test.ts
    - Move the `formatHookMessage` describe block out of `packages/cli/test/check.test.ts` into a new `packages/cli/test/hookMessage.test.ts` that imports from `../src/hookMessage.js`.
    - Leave the `formatHookMessage` import from `../src/index.js` in `check.test.ts` working for the `main()`-level tests.
    - _Requirements: 4.1, 4.3, 4.4_

- [x] 2. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Implement runGate in gate.ts
  - [x] 3.1 Create gate.ts with GateDeps, GateResult and runGate
    - Export `GateDeps` (`check: (ref, ctx) => Promise<Verdict>`, `demo: boolean`) and `GateResult` (`exitCode: 0 | 2`, `stderr: string`). Import `PackageRef`, `Verdict`, `CheckContext` from `@phantom/core`.
    - Export `const DEFAULT_TIMEOUT_MS = 4000` from `gate.ts`, with a comment that it mirrors the CLI default. Do not touch the CLI (it has no timeout constant).
    - Add `deadlineMs?: number` to `GateDeps`. Implement `checkWithDeadline(check, ref, ctx, deadlineMs)` that races `check` against a timer, rejects on timeout, and clears the timer in a `finally` block. The deadline is `deps.deadlineMs ?? 3 * ctx.timeoutMs`.
    - Implement `buildContext(demo)`: Demo_Context (`offline: true`, `now: DEMO_NOW` imported from `./demoBuild.js`, `timeoutMs: DEFAULT_TIMEOUT_MS`, `fixturesDir` = `<repo root>/demo/fixtures`) or Live_Context (`offline: false`, `now: new Date()`, `timeoutMs: DEFAULT_TIMEOUT_MS`). Resolve the repo root with the same URL pattern as `index.ts` and `demoBuild.ts`.
    - Parse stdin JSON. Invalid JSON returns `exitCode 2` with an Unchecked_Message (`Phantom could not check this install...`). Valid JSON with a missing or non-string `tool_input.command` returns `{ exitCode: 0, stderr: '' }` without calling `check`.
    - Call `parseInstallCommand(command, 'hook')`. An empty list returns `{ exitCode: 0, stderr: '' }` without calling `check`.
    - Call `checkWithDeadline` for each ref with `Promise.allSettled`, so a synchronous throw, a rejection or a missed deadline all become a rejection.
    - Build one Block_Text per `BLOCK` or `REVIEW` verdict with `formatHookMessage(verdict, false)`, and one Unchecked_Message (naming `ref.name` and ecosystem, never the raw command) per rejected or timed-out ref. Add no extra text for REVIEW: the formatter already ends REVIEW output with `Ask the user before installing. To allow: add it to .phantom/allowlist.json.` Keep parsed order, join with `\n\n`, omit `ALLOW` verdicts, and return `exitCode 2` when any item exists, else 0.
    - Wrap the whole body in `try/catch` that falls back to the Unchecked_Message with `exitCode 2`, so `runGate` never throws.
    - No `process` stdin/stdout/env access and no `process.exitCode` write in this file.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 6.1, 6.2, 6.3, 6.5, 6.6, 7.1, 7.5_

  - [x] 3.2 Write unit tests for runGate in gate.test.ts
    - Create `packages/cli/test/gate.test.ts` with stub `check` functions (no network).
    - Cover: non-install command; missing `tool_input` / missing command / numeric command (exit 0, `check` not called); invalid JSON (`"{"`, `""`, `"not json"`) gives exit 2 and the Unchecked_Message prefix; one ALLOW; one BLOCK equals `formatHookMessage(verdict, false)`; one REVIEW gives exit 2 and a `stderr` that contains `Ask the user before installing` (the line comes from the existing formatter; do not modify the formatter); two blocking verdicts joined by exactly `\n\n` in input order; `check` throws for one of two refs (Unchecked_Message names the failing package, other blocking Block_Text still present).
    - Deadline: a hanging `check` (never-settling promise) with `deadlineMs: 20` on an install command gives exit 2 and an Unchecked_Message naming the package. With fake timers, a `check` that resolves leaves `vi.getTimerCount() === 0` after `runGate` returns. With fake timers, no `deadlineMs` and a hanging `check`, `runGate` stays pending at `3 * DEFAULT_TIMEOUT_MS - 1` ms and settles with exit 2 at `3 * DEFAULT_TIMEOUT_MS` ms.
    - Demo context: with `demo: true` assert `ctx.offline === true`, `ctx.now === DEMO_NOW`, `ctx.timeoutMs === DEFAULT_TIMEOUT_MS`, `ctx.fixturesDir` ends with `demo/fixtures`. With `demo: false` assert `ctx.offline === false`, `ctx.timeoutMs === DEFAULT_TIMEOUT_MS`, and `ctx.now` is within a few seconds of the current time.
    - _Requirements: 1.3, 1.4, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 5.1, 5.2, 5.3, 5.4, 5.7, 5.8, 5.9, 6.1, 6.2, 6.6_

  - [x] 3.3 Write property test G1 (non-install input allows through)
    - Create `packages/cli/test/gate.property.test.ts` with shared generators and a `fakeVerdict` helper (stub verdicts, no network).
    - **Property 1: G1 - Non-install input allows through without checking**
    - **Validates: Requirements 1.4, 5.2, 8.1**

  - [x] 3.4 Write property test G2 (blocking verdict stops the command)
    - Add to `gate.property.test.ts`. Generate unique package names with a mix of `ALLOW`, `REVIEW` and `BLOCK` verdicts, with at least one blocking.
    - Assert `exitCode 2`, every blocking package named in parsed order, and no `ALLOW` package present.
    - **Property 2: G2 - Any blocking verdict stops the command and names every blocking package in order**
    - **Validates: Requirements 2.2, 2.3, 3.1, 3.2, 3.3, 3.5, 3.7, 8.2**

  - [x] 3.5 Write property test G3 (all ALLOW passes silently)
    - Add to `gate.property.test.ts`.
    - **Property 3: G3 - All-ALLOW verdicts let the command run silently**
    - **Validates: Requirements 2.1, 8.3**

  - [x] 3.6 Write property test G4 (never silently allowed on invalid input or failing check)
    - Add to `gate.property.test.ts`. Cover invalid JSON strings and install commands where `check` throws, rejects or hangs.
    - Use a hanging stub (a never-settling promise) with a small injected `deadlineMs` (10-50 ms) so the test stays fast. Assert that a hanging check on an install gives `exitCode 2` and an Unchecked_Message in `stderr`.
    - **Property 4: G4 - Invalid input or a failing check is never silently allowed**
    - **Validates: Requirements 5.1, 5.3, 5.4, 5.7, 8.4**

  - [x] 3.7 Write property test G5 (totality, no throw, no leakage)
    - Add to `gate.property.test.ts`. Generate arbitrary stdin text and `check` behaviors (`ok`, sync throw, reject, hang).
    - Assert `exitCode` is in {0, 2}, `runGate` never throws, `stderr` has no ESC (`\u001b`) character, and `stderr` does not contain the raw command text.
    - Use the hanging stub with a small injected `deadlineMs` (10-50 ms).
    - Do not use `Math.random()`. The unique marker that stands in for the raw command comes from a fast-check generator (or is a constant), so counterexamples replay with the seed.
    - **Property 5: G5 - Totality, no throw, and no leakage**
    - **Validates: Requirements 2.4, 3.6, 5.5, 5.6, 5.7, 7.1, 8.5**

- [ ] 4. Implement the hook.ts entry point
  - [ ] 4.1 Create hook.ts
    - Create `packages/cli/src/hook.ts`: read stdin to its end as UTF-8, set `demo = process.env.PHANTOM_DEMO === '1'`, call `runGate(stdinText, { check, demo })` with `check` imported from `@phantom/core`, write `stderr` (plus a trailing newline) to process stderr only when non-empty, and set `process.exitCode`.
    - Guard `main()` with the `import.meta.url === pathToFileURL(resolve(process.argv[1])).href` pattern used in `demoBuild.ts`, so importing the module never reads stdin.
    - No verification logic, no formatting, no contract type definitions in this file. The command is `node --import tsx packages/cli/src/hook.ts`.
    - _Requirements: 6.4, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

  - [ ] 4.2 Write integration tests for hook.ts
    - Create `packages/cli/test/hook.integration.test.ts` that spawns `node --import tsx packages/cli/src/hook.ts` with piped stdin and `PHANTOM_DEMO=1`.
    - Run with `cwd` set to the repository root. Case 1: with `PHANTOM_DEMO=1`, the payload `{"tool_input":{"command":"npm install react-codeshift"}}` (fixture `demo/fixtures/registry/npm__react-codeshift.json` exists) exits with code 2 and stderr contains `BLOCK` and `jscodeshift`.
    - Case 2: `{"tool_input":{"command":"ls"}}` exits with code 0 and empty stderr.
    - _Requirements: 6.3, 6.4, 7.2, 7.3, 7.7, 8.6_

  - [ ] 4.3 Write source-text and import-safety tests
    - Add to `gate.test.ts`: `gate.ts` and `hook.ts` source contain no `interface PackageRef`, `interface Verdict` or `interface CheckContext`; `index.ts` source contains no `function formatHookMessage`; `hook.ts` contains no `judge(` and no provider imports; `gate.ts` contains no `process.stdin`, `process.stdout`, `process.stderr`, `process.env` or `process.exitCode`; `gate.ts` does not define its own demo date.
    - Add an import-only test showing that importing `gate.ts` and `hook.ts` reads no stdin and does not set `process.exitCode`.
    - _Requirements: 4.2, 6.5, 7.1, 7.4, 7.5, 7.6_

- [ ] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Final check: pnpm test and pnpm lint
  - Run `pnpm test` and `pnpm lint` from the repository root and fix any failure in the files added or changed by this spec.
  - Confirm `packages/core/src/types.ts`, `judge.ts`, `check.ts` and `parser.ts` are unchanged.
  - _Requirements: 8.6, 8.7_

## Notes

- All test tasks are required; none is optional.
- Each task references specific requirements for traceability.
- Property tests G1 to G5 are separate sub-tasks in one file (`gate.property.test.ts`), so they run in separate waves.
- Tests use injected stub verdicts or `demo/fixtures/` and make no real network call.
- The workflow stops at planning. No task has been run.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2", "3.3"] },
    { "id": 5, "tasks": ["3.4"] },
    { "id": 6, "tasks": ["3.5"] },
    { "id": 7, "tasks": ["3.6"] },
    { "id": 8, "tasks": ["3.7"] },
    { "id": 9, "tasks": ["4.1"] },
    { "id": 10, "tasks": ["4.2", "4.3"] },
    { "id": 11, "tasks": ["5"] },
    { "id": 12, "tasks": ["6"] }
  ]
}
```
