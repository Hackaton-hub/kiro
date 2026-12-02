# Design Document

## Overview

Phantom Gate adds a PreToolUse checkpoint to the Kiro hook pipeline. Before a shell command runs, the Gate extracts the packages it would install, checks each one through the single engine in `packages/core`, and turns the resulting verdicts into a process exit code and a stderr message.

The Gate is split into a pure core (`runGate`) and a thin process shell (`hook.ts`), so the decision logic is testable without spawning a process and without touching stdin, stdout, environment variables or `process.exitCode`.

This design only adds files under `packages/cli/src` and `packages/cli/test`. It does not touch `packages/core/src/types.ts`, `judge.ts`, `check.ts` or `parser.ts`, and it does not read or write `.phantom/allowlist.json`.

## Architecture

### Module Layout

```
packages/cli/src/
├── index.ts          # CLI entry (unchanged behavior); re-exports formatHookMessage
├── hookMessage.ts     # NEW: formatHookMessage(verdict, color) moves here
├── gate.ts            # NEW: runGate(stdinText, deps) — pure, no process I/O
├── hook.ts            # NEW: thin entry point, all process I/O for the Gate
├── demoBuild.ts       # unchanged; still owns DEMO_NOW
└── seance.ts          # unchanged, untouched

packages/cli/test/
├── gate.test.ts            # NEW: unit tests for runGate (examples, fail-safe, demo context)
├── gate.property.test.ts   # NEW: fast-check properties G1-G5
├── hookMessage.test.ts     # NEW: formatHookMessage unit tests, relocated from check.test.ts
├── hook.integration.test.ts # NEW: spawns hook.ts with piped stdin, 2 representative cases
├── check.test.ts           # unchanged except the formatHookMessage describe block moves out
├── demoBuild.test.ts        # unchanged
└── smoke.test.ts            # unchanged
```

## Components and Interfaces

### `hookMessage.ts` (extraction)

`formatHookMessage`, `clean`, `paint`, `evidenceLine`, `ACTION_STYLE`, `DIAGNOSIS_RGB` and `STRENGTH_RANK` move verbatim from `index.ts` to `hookMessage.ts`. No line of the formatter changes, so Requirement 4.3 (identical output before/after the move) holds by construction.

```ts
// packages/cli/src/hookMessage.ts
import type { Action, Diagnosis, Strength, Verdict } from '@phantom/core';

const ACTION_STYLE: Record<Action, { icon: string; rgb: string }> = { /* moved as-is */ };
const DIAGNOSIS_RGB: Record<Diagnosis, string> = { /* moved as-is */ };
const STRENGTH_RANK: Record<Strength, number> = { /* moved as-is */ };

function clean(text: string): string { /* moved as-is */ }
function paint(text: string, rgb: string, color: boolean): string { /* moved as-is */ }
function evidenceLine(verdict: Verdict): string | undefined { /* moved as-is */ }

export function formatHookMessage(verdict: Verdict, color: boolean): string { /* moved as-is */ }
```

`index.ts` then does:

```ts
// packages/cli/src/index.ts
export { formatHookMessage } from './hookMessage.js';
```

keeping `index.ts`'s own export (Requirement 4.4) while removing the second copy (Requirement 4.2). All of `index.ts`'s own uses of `formatHookMessage` switch to importing from `./hookMessage.js`.

### `gate.ts` (the pure core)

```ts
// packages/cli/src/gate.ts
import { parseInstallCommand } from '@phantom/core';
import type { Action, CheckContext, PackageRef, Verdict } from '@phantom/core';
import { formatHookMessage } from './hookMessage.js';
import { DEMO_NOW } from './demoBuild.js';

const REPO_ROOT = /* resolved relative to this file's URL, same pattern as index.ts/demoBuild.ts */;
const UNCHECKED_PREFIX = 'Phantom could not check this install';

// Mirrors the CLI default per-provider timeout. The CLI has no exported constant
// (index.ts and demoBuild.ts hard-code 4000), and the CLI is left untouched.
export const DEFAULT_TIMEOUT_MS = 4000;

export interface GateDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  demo: boolean;
  deadlineMs?: number; // injectable; default 3 x ctx.timeoutMs of the built context
}

export interface GateResult {
  exitCode: 0 | 2;
  stderr: string;
}

function buildContext(demo: boolean): CheckContext {
  return demo
    ? { now: DEMO_NOW, offline: true, timeoutMs: DEFAULT_TIMEOUT_MS, fixturesDir: resolve(REPO_ROOT, 'demo/fixtures') }
    : { now: new Date(), offline: false, timeoutMs: DEFAULT_TIMEOUT_MS };
}

// Races one check against the gate deadline. The timer is cleared as soon as check settles.
async function checkWithDeadline(
  check: GateDeps['check'], ref: PackageRef, ctx: CheckContext, deadlineMs: number,
): Promise<Verdict> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('gate deadline exceeded')), deadlineMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => check(ref, ctx)), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// Three distinct outcomes, so invalid JSON can never be confused with "no command".
type Extracted =
  | { kind: 'invalid-json' }
  | { kind: 'no-command' }
  | { kind: 'command'; command: string };

function extractCommand(stdinText: string): Extracted {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdinText);
  } catch {
    return { kind: 'invalid-json' };
  }
  const command = (parsed as { tool_input?: { command?: unknown } } | null)?.tool_input?.command;
  return typeof command === 'string' ? { kind: 'command', command } : { kind: 'no-command' };
}

export async function runGate(stdinText: string, deps: GateDeps): Promise<GateResult> {
  // 1. Parse JSON; invalid JSON is a fail-safe BLOCK (Requirement 5.1), not silently empty.
  // 2. Extract tool_input.command; missing/non-string -> ALLOW-through, no check call (5.2, 1.4).
  // 3. parseInstallCommand(command, 'hook') -> PackageRef[]; empty -> ALLOW-through (1.4).
  // 4. For each ref, call checkWithDeadline(deps.check, ref, ctx, deps.deadlineMs ?? 3 * ctx.timeoutMs)
  //    under Promise.allSettled — one reject or timeout never cancels the others, and never
  //    lets runGate throw (5.3, 5.6, 5.7, 5.8, 5.9, 7.1).
  // 5. Build Block_Text per Blocking_Verdict or per failed ref (Unchecked_Message), in input order (3.3).
  // 6. Join Block_Text items with '\n\n' (3.2); exitCode 2 if any block/review/failure, else 0 (2.x).
}
```

`runGate` never imports `node:process`, `node:readline` or any stdin/stdout module, and it never reads `process.env`. This is enforced by Requirement 7.1 and checked with a source-text test (see Testing Strategy).

### `hook.ts` (thin entry point)

```ts
// packages/cli/src/hook.ts
import { check } from '@phantom/core';
import { runGate } from './gate.js';

async function readStdin(): Promise<string> { /* collect process.stdin to end, utf8 */ }

async function main(): Promise<void> {
  const stdinText = await readStdin();
  const demo = process.env.PHANTOM_DEMO === '1';
  const { exitCode, stderr } = await runGate(stdinText, { check, demo });
  if (stderr !== '') process.stderr.write(`${stderr}\n`);
  process.exitCode = exitCode;
}

// Guard mirrors demoBuild.ts: importing hook.ts in a test never starts the process flow (7.6).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
```

`hook.ts` contains no `if (verdict...)` branching, no provider logic and no formatting — only stdin collection, one environment read, the `runGate` call, and writing the result. This satisfies Requirement 7.4.

### `demoBuild.ts` — no change needed

Checked whether importing `demoBuild.ts` from `gate.ts` has side effects: `demoBuild.ts` only runs its `main()` body under the `import.meta.url === pathToFileURL(...)` guard, identical in shape to the guard already used in `index.ts`. Importing it for `DEMO_NOW` (and, transitively, `DEFAULT_FIXTURES_DIR`/`DEFAULT_OUT_DIR`, which are plain `join()` calls) triggers no file system access, no `check()` call and no `console.log`. **Conclusion: `DEMO_NOW` stays in `demoBuild.ts`.** No extraction into a separate module is needed — Requirement 6.5 is satisfied by importing the existing constant directly: `import { DEMO_NOW } from './demoBuild.js'`.

## Data Flow

```
Stdin_Text (JSON string)
   │
   ▼
extractCommand()  ──► invalid-json ──► GateResult { exitCode: 2, stderr: Unchecked_Message }
   │              ──► no-command   ──► GateResult { exitCode: 0, stderr: '' }   (no check() call)
   │ (kind: 'command')
   ▼
parseInstallCommand(command, 'hook')  ──► []  ──► GateResult { exitCode: 0, stderr: '' }
   │ (PackageRef[], length ≥ 1)
   ▼
buildContext(deps.demo)  ──► CheckContext (Demo_Context or Live_Context)
   │
   ▼
Promise.allSettled(refs.map(ref => checkWithDeadline(deps.check, ref, ctx, deadlineMs)))
   │
   ├─ fulfilled Verdict, action ALLOW   ──► no Block_Text
   ├─ fulfilled Verdict, action BLOCK/REVIEW ──► Block_Text = formatHookMessage(verdict, false)
   └─ rejected or deadline exceeded     ──► Block_Text = Unchecked_Message naming the ref
   │
   ▼
Block_Text[] (input order) joined by '\n\n'
   │
   ▼
GateResult { exitCode: blocks.length > 0 ? 2 : 0, stderr: joined text or '' }
```

Invalid JSON short-circuits before the parser stage and produces its own fail-safe `GateResult` (exitCode 2, Unchecked_Message), per Requirement 5.1. It never falls through the "no command" path, which is reserved for valid JSON with a missing or non-string command (Requirement 5.2, exitCode 0).

## Error Handling

| Situation | Requirement | Behavior |
|---|---|---|
| Stdin_Text is not valid JSON | 5.1 | `exitCode: 2`, `stderr` starts with the Unchecked_Message prefix |
| Valid JSON, `tool_input.command` missing or not a string | 5.2 | `exitCode: 0`, `stderr: ''`, `deps.check` never called |
| `deps.check` throws synchronously or rejects for a ref | 5.3, 5.4 | `exitCode: 2`, `stderr` includes an Unchecked_Message that may name that ref's package |
| `deps.check` does not settle within the gate deadline for one ref | 5.7, 5.8, 5.9 | The ref is treated as unchecked: Unchecked_Message naming the ref, `exitCode: 2`. The deadline is `deps.deadlineMs`, default `3 * ctx.timeoutMs` of the built context (12000 ms with `DEFAULT_TIMEOUT_MS`). `checkWithDeadline` clears its timer in a `finally` block, so no timer leaks once `check` settles. |
| Any other internal error | 5.6, 7.1 | `runGate` wraps its own body in a `try { ... } catch` that funnels to the same Unchecked_Message + exitCode 2 path; `runGate` never throws and never rejects |
| Raw command must never leak | 5.5 | The command string is never placed into any Block_Text or Unchecked_Message; only `ref.name`, `ref.ecosystem` and verdict fields (already cleaned by `formatHookMessage`) are used |

`Promise.allSettled` (not `Promise.all`) is the key implementation choice: it guarantees `runGate` observes every ref's outcome, so one throwing `deps.check` call never causes `runGate` itself to reject (Requirement 5.6, 7.1).

## Demo Context

```ts
function buildContext(demo: boolean): CheckContext {
  return demo
    ? { now: DEMO_NOW, offline: true, timeoutMs: DEFAULT_TIMEOUT_MS, fixturesDir: resolve(REPO_ROOT, 'demo/fixtures') }
    : { now: new Date(), offline: false, timeoutMs: DEFAULT_TIMEOUT_MS };
}
```

- `DEFAULT_TIMEOUT_MS = 4000` is one exported constant in `gate.ts`, used by both contexts. It mirrors the CLI default. The CLI has no timeout constant (`packages/cli/src/index.ts` around line 150 and `demoBuild.ts` line 38 hard-code 4000), and this spec does not touch the CLI.
- `DEMO_NOW` is imported from `demoBuild.ts`, never redefined (Requirement 6.5).
- `REPO_ROOT` is resolved the same way as in `index.ts` and `demoBuild.ts`: `resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')`.
- `hook.ts` sets `deps.demo = process.env.PHANTOM_DEMO === '1'`; `runGate` itself never reads `process.env` (Requirement 6.4, 7.1).

## Interfaces

```ts
// packages/cli/src/gate.ts
export interface GateDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  demo: boolean;
  deadlineMs?: number;
}
export interface GateResult {
  exitCode: 0 | 2;
  stderr: string;
}
export const DEFAULT_TIMEOUT_MS = 4000;
export function runGate(stdinText: string, deps: GateDeps): Promise<GateResult>;
```

`PackageRef`, `Verdict` and `CheckContext` are imported from `@phantom/core` in both `gate.ts` and `hook.ts`; no local equivalent is defined anywhere in `packages/cli` (Requirement 7.5).

## Data Models

The Gate defines exactly two new local types, both plain data shapes with no behavior, and reuses every contract type from `@phantom/core` unchanged:

```ts
// packages/cli/src/gate.ts
export interface GateDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>; // Check_Engine signature
  demo: boolean;
  deadlineMs?: number; // default 3 x ctx.timeoutMs
}

export interface GateResult {
  exitCode: 0 | 2;
  stderr: string;
}
```

| Type | Owner | Notes |
|---|---|---|
| `PackageRef` | `@phantom/core` (`types.ts`) | Produced by `parseInstallCommand`, consumed unchanged by `deps.check` |
| `CheckContext` | `@phantom/core` (`types.ts`) | Built locally by `buildContext(demo)`; never redefined |
| `Verdict` | `@phantom/core` (`types.ts`) | Returned by `deps.check`; only `action`, `package.name`, `package.ecosystem` and the fields `formatHookMessage` already reads are consulted |
| `GateDeps` | `gate.ts` (new) | Injected dependencies; `check` has the Check_Engine signature, `demo` mirrors `PHANTOM_DEMO`, `deadlineMs` is the optional gate deadline |
| `GateResult` | `gate.ts` (new) | `exitCode` is restricted to the literal union `0 \| 2`; `stderr` is plain text, never containing ANSI escapes or the raw command |

No new type is added to `packages/core`, and no contract type (`Verdict`, `Signal`, `PackageRef`, `Evidence`) is redefined locally, per the team's one-contract rule.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: G1 — Non-install input allows through without checking

For any Stdin_Text that is valid JSON and either has no usable string at `tool_input.command` or has a command that parses to zero `PackageRef` items, `runGate` SHALL return `{ exitCode: 0, stderr: '' }` and SHALL NOT call `Gate_Deps.check`.

**Validates: Requirements 1.4, 5.2**

### Property 2: G2 — Any blocking verdict stops the command and names every blocking package in order

For any install command whose parsed packages yield at least one verdict with action `BLOCK` or `REVIEW`, `runGate` SHALL return `exitCode: 2`, and `stderr` SHALL contain, in the same order as the parsed packages, one Block_Text for every such package and SHALL omit every package whose verdict is `ALLOW`.

**Validates: Requirements 2.2, 2.3, 3.1, 3.2, 3.3, 3.5, 3.7**

### Property 3: G3 — All-ALLOW verdicts let the command run silently

For any install command whose parsed packages all yield a verdict with action `ALLOW`, `runGate` SHALL return `{ exitCode: 0, stderr: '' }`.

**Validates: Requirements 2.1**

### Property 4: G4 — Invalid input or a failing check is never silently allowed

For any Stdin_Text that is not valid JSON, or for any install command for which `Gate_Deps.check` throws, rejects or does not settle within the Gate_Deadline for at least one `PackageRef`, `runGate` SHALL return `exitCode: 2` and a `stderr` that contains an Unchecked_Message, which MAY name the failing package.

**Validates: Requirements 5.1, 5.3, 5.4, 5.7**

### Property 5: G5 — Totality, no throw, and no leakage

For any Stdin_Text and any behavior of `Gate_Deps.check` (resolving, rejecting, throwing synchronously or never settling), `runGate` SHALL resolve to a `GateResult` whose `exitCode` is `0` or `2`, SHALL NOT throw or reject, and the returned `stderr` SHALL contain no ANSI escape sequence and SHALL NOT contain the raw command text.

**Validates: Requirements 2.4, 3.6, 5.5, 5.6, 5.7, 7.1**

## Testing Strategy

### Unit / example tests (`gate.test.ts`)

- Valid JSON, non-install command (e.g. `ls -la`) → `exitCode 0`, `stderr ''`, `check` not called.
- Valid JSON, `tool_input.command` missing / `tool_input` missing / command is a number → `exitCode 0`, `stderr ''`, `check` not called.
- Invalid JSON (`"{"`, `""`, `"not json"`) → `exitCode 2`, `stderr` starts with the Unchecked_Message prefix.
- One ALLOW verdict → `exitCode 0`, `stderr ''`.
- One BLOCK verdict → `exitCode 2`, `stderr === formatHookMessage(verdict, false)`.
- One REVIEW verdict → `exitCode 2`, `stderr` contains `Ask the user before installing`. This line already comes from `formatHookMessage`; `gate.ts` adds nothing and the formatter is not modified.
- Hanging `check` (never-settling promise) with `deadlineMs: 20` on an install command → `exitCode 2`, Unchecked_Message naming the package.
- Timer cleanup: with fake timers (`vi.useFakeTimers`), after a `check` that resolves, `vi.getTimerCount()` is 0 once `runGate` returns.
- Default deadline: with fake timers and a hanging `check` and no `deadlineMs`, `runGate` stays pending at `3 * DEFAULT_TIMEOUT_MS - 1` ms and settles with `exitCode 2` at `3 * DEFAULT_TIMEOUT_MS` ms.
- Two Blocking_Verdicts → `stderr` is the two Block_Text joined by exactly one blank line (`\n\n`), in input order.
- `deps.check` throws for one of two refs → `exitCode 2`, `stderr` contains an Unchecked_Message naming the failing package, and still contains the Block_Text for the other ref if it was blocking.
- `deps.demo === true` → stub `check` captures `ctx`; assert `ctx.offline === true`, `ctx.now === DEMO_NOW`, `ctx.timeoutMs === DEFAULT_TIMEOUT_MS`, `ctx.fixturesDir` ends with `demo/fixtures`.
- `deps.demo === false` → stub `check` captures `ctx`; assert `ctx.offline === false`, `ctx.timeoutMs === DEFAULT_TIMEOUT_MS`, `ctx.now` is within a few seconds of `Date.now()`.
- Source-text checks (same pattern as the existing `seance` test in `check.test.ts`): `gate.ts` and `hook.ts` source does not contain `interface PackageRef`, `interface Verdict` or `interface CheckContext`; `index.ts` source does not contain `function formatHookMessage`; `hook.ts` source contains no `judge(` / provider imports.
- Import-only test: importing `gate.ts` and `hook.ts` causes no `process.stdin` read and no `process.exitCode` write (mirrors the `demoBuild.ts` "importing never writes anything" guarantee).

### `hookMessage.test.ts`

The `formatHookMessage` describe block moves out of `check.test.ts` into `hookMessage.test.ts`, importing from `../src/hookMessage.js` directly. `check.test.ts` keeps its `formatHookMessage` import from `../src/index.js` (the re-export) for the `main()`-level tests that already exercise it indirectly, so the existing import in `check.test.ts` (`import { ..., formatHookMessage, ... } from '../src/index.js'`) continues to resolve unchanged (Requirement 4.4).

### `hook.integration.test.ts`

Two representative cases, spawned as a real child process (`node --import tsx packages/cli/src/hook.ts`) with piped stdin, no PBT here (process spawn is slow and deterministic per Requirement 8's "representative examples" guidance for I/O-boundary code):

1. Stdin = `{"tool_input":{"command":"npm install react-codeshift"}}`, `PHANTOM_DEMO=1`, cwd = repo root (fixture `demo/fixtures/registry/npm__react-codeshift.json` exists) → child exits with code 2, stderr contains `BLOCK` and `jscodeshift`.
2. Stdin = `{"tool_input":{"command":"ls"}}` → child exits with code 0, stderr is empty.

### Property tests (`gate.property.test.ts`)

All properties use a fake Check_Engine (`fc`-driven, in-memory map from normalized name to a canned `Verdict` or a failure) and fixture-free `PackageRef`s built directly by a generator — no real network, no `demo/fixtures` file reads required for these properties (satisfying Requirement 8.6; `gate.test.ts`'s demo-context assertions are the ones that touch the real `demo/fixtures` path value, as a string, without reading it).

```ts
import fc from 'fast-check';
import { runGate } from '../src/gate.js';
import type { Action, CheckContext, Diagnosis, PackageRef, Verdict } from '@phantom/core';

const actionArb: fc.Arbitrary<Action> = fc.constantFrom('ALLOW', 'REVIEW', 'BLOCK');
const diagnosisArb: fc.Arbitrary<Diagnosis> = fc.constantFrom('LIVING', 'GHOST', 'POSSESSED', 'CURSED', 'FOG');

// Package names drawn from a small alphabet so install commands parse deterministically
// and so names stay distinguishable from each other and from the raw command text.
const nameArb = fc.stringMatching(/^[a-z][a-z0-9-]{1,12}$/);

const installCommandArb = fc
  .array(nameArb, { minLength: 1, maxLength: 4 })
  .map((names) => `npm install ${names.join(' ')}`);

// A command guaranteed to parse to zero PackageRef (comment, cd, echo, ls, empty string...).
const nonInstallCommandArb = fc.constantFrom('ls -la', 'echo hi', 'cd /tmp', '', '   ', 'git status');

function fakeVerdict(name: string, action: Action, diagnosis: Diagnosis): Verdict { /* minimal valid Verdict, as in check.test.ts's fakeVerdict */ }

// A hanging stub: the returned promise never settles. Always paired with a small deadlineMs (10-50 ms).
const hangingCheck = (_ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => new Promise<Verdict>(() => {});

// A fake Check_Engine keyed by normalized name, with an optional set of names that throw.
function makeFakeCheck(outcomes: Map<string, Action>, failing: Set<string>) {
  return async (ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => {
    if (failing.has(ref.normalizedName)) throw new Error('boom');
    return fakeVerdict(ref.name, outcomes.get(ref.normalizedName) ?? 'ALLOW', 'LIVING');
  };
}
```

**G1 — non-install input never calls check and always allows through**

```ts
it('G1: a non-install command, or input with no usable command, allows through without calling check', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        nonInstallCommandArb.map((command) => JSON.stringify({ tool_input: { command } })),
        fc.jsonValue().map((v) => JSON.stringify(v)),          // valid JSON, no tool_input.command string
        fc.string({ maxLength: 20 }),                           // may or may not be valid JSON
      ),
      async (stdinText) => {
        let called = false;
        const deps = { check: async () => { called = true; return fakeVerdict('x', 'ALLOW', 'LIVING'); }, demo: true };
        // Only assert the "no call" half when the text is NOT invalid JSON (that's G4's job).
        let parsesAsJson = true;
        try { JSON.parse(stdinText); } catch { parsesAsJson = false; }
        const result = await runGate(stdinText, deps);
        if (parsesAsJson) {
          expect(result).toEqual({ exitCode: 0, stderr: '' });
          expect(called).toBe(false);
        }
      },
    ),
    { numRuns: 200 },
  );
});
```

**G2 — any BLOCK/REVIEW verdict forces exitCode 2 and names every such package, in order**

```ts
it('G2: any BLOCK or REVIEW verdict forces exitCode 2 and stderr names every blocking package in order', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }),
      fc.array(fc.constantFrom<Action>('ALLOW', 'REVIEW', 'BLOCK'), { minLength: 1, maxLength: 4 }),
      async (names, rawActions) => {
        const actions = names.map((_, i) => rawActions[i % rawActions.length] as Action);
        fc.pre(actions.some((a) => a !== 'ALLOW'));
        // Names must not be substrings of each other, so indexOf and not.toContain stay unambiguous.
        fc.pre(names.every((a, i) => names.every((b, j) => i === j || !b.includes(a))));
        const stdinText = JSON.stringify({ tool_input: { command: `npm install ${names.join(' ')}` } });
        const outcomes = new Map(names.map((n, i) => [n, actions[i] as Action]));
        const result = await runGate(stdinText, { check: makeFakeCheck(outcomes, new Set()), demo: true });

        expect(result.exitCode).toBe(2);
        const blocking = names.filter((_, i) => actions[i] !== 'ALLOW');
        let lastIndex = -1;
        for (const name of blocking) {
          const idx = result.stderr.indexOf(name);
          expect(idx).toBeGreaterThan(lastIndex);
          lastIndex = idx;
        }
        for (const name of names.filter((_, i) => actions[i] === 'ALLOW')) {
          expect(result.stderr).not.toContain(name);
        }
      },
    ),
    { numRuns: 200 },
  );
});
```

**G3 — all-ALLOW verdicts give exitCode 0 and empty stderr**

```ts
it('G3: when every verdict is ALLOW, runGate returns exitCode 0 and empty stderr', async () => {
  await fc.assert(
    fc.asyncProperty(fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }), async (names) => {
      const stdinText = JSON.stringify({ tool_input: { command: `npm install ${names.join(' ')}` } });
      const outcomes = new Map(names.map((n) => [n, 'ALLOW' as Action]));
      const result = await runGate(stdinText, { check: makeFakeCheck(outcomes, new Set()), demo: true });
      expect(result).toEqual({ exitCode: 0, stderr: '' });
    }),
    { numRuns: 200 },
  );
});
```

**G4 — invalid JSON or a throwing check gives exitCode 2**

```ts
it('G4: invalid JSON, or an install command whose check throws or hangs, gives exitCode 2', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.string({ maxLength: 30 }).filter((s) => { try { JSON.parse(s); return false; } catch { return true; } }),
        fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }).map((names) => ({ names, mode: 'throw' as const })),
        fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }).map((names) => ({ names, mode: 'hang' as const })),
      ),
      async (input) => {
        if (typeof input === 'string') {
          const result = await runGate(input, { check: async () => fakeVerdict('x', 'ALLOW', 'LIVING'), demo: true });
          expect(result.exitCode).toBe(2);
          expect(result.stderr.startsWith('Phantom could not check this install')).toBe(true);
        } else {
          const { names, mode } = input;
          const stdinText = JSON.stringify({ tool_input: { command: `npm install ${names.join(' ')}` } });
          // The hanging stub never settles; the small injected deadline keeps the test fast.
          const check = mode === 'hang' ? hangingCheck : makeFakeCheck(new Map(), new Set(names));
          const result = await runGate(stdinText, { check, demo: true, deadlineMs: 20 });
          expect(result.exitCode).toBe(2);
          for (const name of names) expect(result.stderr).toContain(name);
        }
      },
    ),
    { numRuns: 200 },
  );
});
```

**G5 — totality, no throw, exit code domain, no ANSI, no raw command leak**

```ts
it('G5: runGate always resolves to exitCode 0 or 2, never throws, and never leaks ANSI or the raw command', async () => {
  const ESC = '\u001b';
  await fc.assert(
    fc.asyncProperty(
      fc.string({ maxLength: 60 }),
      // The marker comes from a generator, so a failing counterexample replays with the seed.
      fc.stringMatching(/^zzzmarker[a-z0-9]{6,10}$/),
      fc.constantFrom<'ok' | 'throw-sync' | 'reject' | 'hang'>('ok', 'throw-sync', 'reject', 'hang'),
      fc.boolean(),
      async (stdinText, marker, behavior, demo) => {
        const check = (ref: PackageRef, ctx: CheckContext): Promise<Verdict> => {
          if (behavior === 'throw-sync') throw new Error('boom'); // synchronous throw, not an async rejection
          if (behavior === 'reject') return Promise.reject(new Error('boom'));
          if (behavior === 'hang') return hangingCheck(ref, ctx);
          return Promise.resolve(fakeVerdict(ref.name, 'BLOCK', 'GHOST'));
        };
        // The marker stands in for "the raw command": folded into stdinText, it must
        // never surface verbatim in stderr as the full original string.
        const withMarker = `${stdinText}${marker}`;
        const result = await runGate(withMarker, { check, demo, deadlineMs: 20 });

        expect([0, 2]).toContain(result.exitCode);
        expect(result.stderr).not.toContain(ESC);
        expect(result.stderr).not.toContain(withMarker);
      },
    ),
    { numRuns: 200 },
  );
});
```

Note: G4 and G5 use the hanging stub (a never-settling promise) together with a small injected `deadlineMs` (20 ms here, 10-50 ms in general), so the tests stay fast. No test uses `Math.random()`: every unique value comes from a fast-check generator or is a constant. Because `fc.string` rarely produces a parseable install command, G5 mostly exercises the invalid-JSON and no-command paths. The `gate.test.ts` unit tests cover the "one ref fails, others succeed" interleaving and the hanging-check cases explicitly.

### Running together

`gate.property.test.ts`, `gate.test.ts` and `hookMessage.test.ts` run under the existing root `pnpm test` (Vitest) and `pnpm lint` scripts alongside the rest of `packages/cli`; no new script is added.
