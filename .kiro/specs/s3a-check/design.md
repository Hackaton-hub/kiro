# Design Document

## Overview

S3a adds the `check` function that is the one place every surface calls to get a `Verdict`: it runs the eight providers in parallel, concatenates their signals in a fixed order, and hands them to the existing `judge`. It also wires `phantom check` in the CLI, adds a `demo:build` script that pre-renders verdicts for the web page's offline fixtures, and adds the missing `demo-snooper-lib` registry fixture.

No new verdict logic is introduced. `check` is plumbing: it gathers signals and applies one fallback rule (registry unreachable → `net.unreachable`). All ALLOW/REVIEW/BLOCK decisions still come from `judge`.

## Architecture

```mermaid
flowchart LR
    CLI["phantom check (CLI)"] --> Check
    MCP["MCP (future)"] --> Check
    Web["demo:build (Demo_Builder)"] --> Check
    Check["check(ref, ctx, options?)"] --> Providers
    Providers["8 providers, in parallel\n(each wrapped in a deadline race)"] --> Concat["concat signals\nin Provider_List order"]
    Concat --> Judge["judge(ref, signals, ctx)"]
    Judge --> Verdict
```

`check` lives in `packages/core/src/check.ts` and is exported from `packages/core/src/index.ts`, next to `judge`. It imports the eight provider instances already exported there (`registryProvider`, `osvProvider`, `nameProvider`, `grimoireProvider`, `ledgerProvider`, `clockProvider`, `mediumProvider`, `eyeProvider`) to build the default `Provider_List`.

## Components and Interfaces

### `check`

```ts
// packages/core/src/check.ts
export interface CheckOptions {
  providers?: SignalProvider[]; // replaces the default Provider_List when present
}

export async function check(
  ref: PackageRef,
  ctx: CheckContext,
  options?: CheckOptions,
): Promise<Verdict>;
```

Behavior:

1. Resolve the provider list: `options?.providers ?? DEFAULT_PROVIDERS`, where `DEFAULT_PROVIDERS` is the Provider_List in contract order.
2. For each provider, start a deadline race (see below) and collect a `Signal[]` for that provider — never let one provider's failure reject the overall `Promise.all`.
3. Concatenate the per-provider arrays in `DEFAULT_PROVIDERS`/`options.providers` order (not settlement order) into one `Signal[]`.
4. Call `judge(ref, signals, ctx)` and return its result unmodified.
5. The whole function body runs in a `try { ... } catch { ... }` so that any unexpected throw (e.g. a malformed `ctx`) still produces a `Verdict` via `judge(ref, unreachableFallback(ref, ctx, 'check failed'), ctx)` (REVIEW + FOG, never ALLOW) instead of propagating. This is a last-resort guard; step 2 already isolates individual provider failures.

#### Per-provider deadline and timer cleanup

Each provider call is wrapped like this (conceptually):

```ts
async function runWithDeadline(
  provider: SignalProvider,
  ref: PackageRef,
  ctx: CheckContext,
): Promise<Signal[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), 2 * ctx.timeoutMs);
  });
  try {
    const result = await Promise.race([provider.collect(ref, ctx), timeout]);
    return result === 'timeout' ? [] : result;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
```

The `finally` block clears the timer as soon as the race settles, whether the provider resolved, rejected, or the deadline fired first. This is the only path that creates a timer, so once every provider's `runWithDeadline` call has settled, no timer from `check` remains pending — the Node event loop (and therefore the CLI process) is free to exit as soon as the verdict is printed, with no `--unref`-style workaround needed.

`registryProvider` uses a dedicated wrapper, `runRegistryWithDeadline`, that behaves the same but on rejection or timeout returns one `net.unreachable` signal (strength `strong`) instead of `[]`:

```ts
function unreachableFallback(ref: PackageRef, ctx: CheckContext, why: string): Signal[] {
  return [{
    id: 'net.unreachable',
    organ: 'registry',
    strength: 'strong',
    summary: `Could not reach the ${ref.ecosystem} registry to verify ${ref.name}.`,
    evidence: [{ label: 'check failed', value: why, source: 'check:deadline', observedAt: ctx.now.toISOString() }],
  }];
}
```

This mirrors the shape `registryProvider` itself already produces on error (see `unreachable()` in `providers/registry.ts`), so `check`'s fallback and the provider's own internal fallback look identical to a caller. `check` only needs this extra wrapper because `registryProvider.collect` is expected to already catch its own errors (contract: "a provider never throws... returns `net.unreachable`"); the fallback in `check` exists purely to cover the deadline case, where the provider is still running when the 2×timeout elapses and `check` cannot wait for it.

Providers are identified by reference (`provider === registryProvider`) or, more robustly, by `provider.organ === 'registry'`, so a caller passing a custom `options.providers` list still gets the special fallback if they include the registry organ.

### Judge rule 5 (registry unreachable)

`packages/core/src/judge.ts` gains rule 5, checked after rule 1 so `registry.not_found` keeps priority. When the signals contain a `net.unreachable` signal with `organ === 'registry'` and no `registry.not_found`, the Judge returns action `REVIEW` and diagnosis `FOG`, with a headline of at most 80 characters (for example "Could not verify this package: the registry is unreachable.") and at least one plain-English reason (for example "We could not reach the registry, so this package is unverified."). If both signals are present, rule 1 applies and the result is `BLOCK` / `GHOST`. This is what makes the fallback signal from `check` (Requirement 1.6) safe: an unverifiable package is never `ALLOW`.

### CLI command (`phantom check`)

Added to `packages/cli/src/index.ts` (today a placeholder; `check` replaces the stub logic). Parsing and printing are split into small pure functions for testability:

- `parseCheckArgs(argv: string[]): { ecosystem, spec, json, demo, fixtures, now } | { error: string }` — pure, no I/O.
- `buildCheckRef(ecosystem, spec, source: 'cli'): PackageRef` — uses `splitNameAndVersion` + `normalize` (both already in `packages/core`).
- `formatHookMessage(verdict: Verdict, color: boolean): string` — builds the 5-line Hook_Message from the design-theme steering; shared so a later MCP/hook surface can reuse it if useful, but only required here for the CLI.
- `exitCodeFor(action: Action): 0 | 1 | 2` — `ALLOW → 0`, `REVIEW → 1`, `BLOCK → 2`.

`main()` wiring:

```ts
const parsed = parseCheckArgs(process.argv.slice(2));
if ('error' in parsed) { process.stderr.write(parsed.error + '\n'); process.exit(3); }
const ref = buildCheckRef(parsed.ecosystem, parsed.spec, 'cli');
const ctx: CheckContext = {
  now: parsed.now ?? new Date(),
  offline: parsed.demo,
  timeoutMs: 4000,
  // --fixtures wins over the --demo default (Requirement 2.4)
  fixturesDir: parsed.fixtures ?? (parsed.demo ? 'demo/fixtures' : undefined),
};
const verdict = await check(ref, ctx);
process.stdout.write(parsed.json ? JSON.stringify(verdict) + '\n' : formatHookMessage(verdict, !process.env.NO_COLOR) + '\n');
process.exitCode = exitCodeFor(verdict.action);
```

The CLI sets `process.exitCode` and does not call `process.exit(...)`, so stdout is flushed before the process ends and redirected JSON output is not truncated. Because every timer started inside `check` is cleared before it resolves (see above), the event loop empties by itself. The usage-error path (exit code 3) also sets `process.exitCode = 3` and returns.

Validation (exit code 3, one usage line on stderr): ecosystem not `npm`/`pypi`, empty spec, invalid `--now`, unknown option, or an option missing its required value. `seance` keeps its own entry point (`packages/cli/src/seance.ts`) untouched; `check` is additive.

### Demo verdict build (`demo:build`)

New file `packages/cli/src/demoBuild.ts` (or a small script under `scripts/`, run via `tsx`), exported as a pure function for testing:

```ts
export async function buildDemoVerdicts(fixturesDir: string, outDir: string, now: Date): Promise<string[]>; // returns written file paths
```

Behavior:

1. List `<fixturesDir>/registry/*.json`.
2. Keep only names matching `^(npm|pypi)__(.+)\.json$` (the ecosystem prefix check from Requirement 3.4); files like `ghost.json`, `healthy.json`, `possessed.json` are skipped.
3. For each kept file, derive `{ ecosystem, name }`, build a `PackageRef` with `normalize(ecosystem, name)` and `source: 'web'`, and call `check(ref, { now, offline: true, timeoutMs: 4000, fixturesDir })` (the function's `fixturesDir` parameter, no hard-coded path).
4. Write the returned `Verdict` as pretty JSON to `demo/verdicts/<ecosystem>__<name>.json`.

The script uses the same launcher as the existing `seance` command (`tsx` is already a dependency of `packages/cli`, so no new dependency). `packages/cli/package.json` gains `"demo:build": "tsx src/demoBuild.ts"` and the root `package.json` gains:

```json
"demo:build": "pnpm --filter @phantom/cli demo:build"
```

`pnpm --filter` runs in `packages/cli`, so the script entry point resolves the repository root from its own file location and passes `<root>/demo/fixtures` and `<root>/demo/verdicts` to `buildDemoVerdicts`, instead of relying on the working directory.

`test`, `lint` and `demo` do not call it (Requirement 3.5); `demo:build` is run manually or by a separate CI/release step, not part of the default scripts.

### Snooper registry fixture

New file `demo/fixtures/registry/npm__demo-snooper-lib.json`, following the structure of `npm__demo-possessed-lib.json`:

```json
{
  "status": 200,
  "weeklyDownloads": 8,
  "body": {
    "_id": "demo-snooper-lib",
    "name": "demo-snooper-lib",
    "description": "Fake fixture. Reads files outside the package to demonstrate the Eye's secret-access check.",
    "dist-tags": { "latest": "0.0.1" },
    "versions": {
      "0.0.1": { "name": "demo-snooper-lib", "version": "0.0.1", "main": "index.js", "license": "MIT" }
    },
    "time": {
      "created": "2026-11-25T00:00:00.000Z",
      "0.0.1": "2026-11-25T00:00:00.000Z",
      "modified": "2026-11-25T00:00:00.000Z"
    },
    "maintainers": [{ "name": "demo-newcomer", "email": "newcomer@example.invalid" }],
    "license": "MIT"
  }
}
```

`created` is within 7 days of the fixed demo clock `2026-11-30T00:00:00Z` (Requirement 4.1), `weeklyDownloads` is below 100 (4.2), there is no `scripts` block and no real code in `body` (4.3 — the Eye's own code lives in the separate `demo/fixtures/eye/demo-snooper-lib/` folder).

## Data Models

No changes to `packages/core/src/types.ts`. `check` consumes and produces only the existing `PackageRef`, `CheckContext`, `Signal` and `Verdict` types. The one new exported type is `CheckOptions` (shown above), additive and optional.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Check never throws

For any `PackageRef`, `CheckContext`, and any set of fake providers that synchronously throw, reject, hang past the deadline, or return malformed arrays, calling `check` SHALL resolve to a `Verdict` and SHALL NOT throw or leave the returned promise rejected.

**Validates: Requirements 1.5, 1.6, 1.7**

### Property 2: Signals are the providers' signals, concatenated in order

For any list of fake providers with distinguishable signals, and any subset of them configured to reject or hang, `Verdict.signals` SHALL equal the concatenation, in provider-list order, of each surviving provider's own signals, with a rejecting/timed-out provider contributing no signal — except a provider with `organ === 'registry'`, whose failure SHALL contribute exactly one `net.unreachable` signal of strength `strong` with at least one `Evidence` item, in the position that provider occupies in the list.

**Validates: Requirements 1.1, 1.2, 1.4, 1.5, 1.6**

### Property 3: Registry failure is never ALLOW

For any `PackageRef` and `CheckContext` where the registry provider rejects or does not settle within the deadline, and any configuration of the other providers, `Verdict.action` SHALL NOT be `ALLOW`. This follows from the `net.unreachable` fallback and from Judge rule 5, which turns a registry `net.unreachable` signal into `REVIEW` / `FOG` (or `BLOCK` / `GHOST` when `registry.not_found` is also present).

**Validates: Requirements 1.6, 5.1, 5.3**

### Property 4: Verdict carries the input package unchanged

For any `PackageRef` passed to `check`, `Verdict.package` SHALL deep-equal that same `PackageRef`, and `Verdict` SHALL otherwise equal what `judge(ref, signals, ctx)` would return for the concatenated signals (`check` does not modify the Judge's output).

**Validates: Requirements 1.3**

### Property 5: No timer remains pending after check resolves

For any set of fake providers (some fast, some slow, some never resolving), once the promise returned by `check` has resolved, the number of pending timers created by `check` SHALL be zero.

**Validates: Requirements 1.5, 1.6** (supports the deadline mechanism; tested with Vitest fake timers and `vi.getTimerCount()`)

## Error Handling

- A provider that throws synchronously or returns a rejected promise: caught inside `runWithDeadline`, treated as `[]` (or the registry fallback).
- A provider that never settles: caught by the `2 × ctx.timeoutMs` race; same treatment, and its timer is cleared in `finally` either way.
- A provider that returns something other than `Signal[]` (e.g. `undefined`, a thrown value already caught above): defensively coerced to `[]` via `Array.isArray(result) ? result : []` before concatenation, so one misbehaving provider cannot crash `judge`.
- `judge` itself does not throw (existing code, pure function over plain data) — `check`'s outer `try/catch` around the whole flow is a last-resort guard, not expected to trigger in practice.
- CLI: all parse errors (bad ecosystem, empty spec, bad `--now`, unknown/incomplete option) produce one usage line on stderr and exit code 3, never a partial verdict.
- `demo:build`: a fixture file that fails to parse is skipped with a message on stderr (not required by the acceptance criteria, but keeps the script from crashing on one bad file); `check` itself already treats a missing/corrupt registry fixture as `net.unreachable` via `registryProvider`'s existing offline path.

## Testing Strategy

**Unit tests** (`packages/core/test/check.test.ts`):
- Default provider list order matches the contract's Provider_List.
- `options.providers` overrides the default list (Requirement 1.4), including an empty list.
- Registry-organ provider rejecting/timing out yields the `net.unreachable` fallback signal with evidence.
- A non-registry provider rejecting/timing out yields no signal, others unaffected.
- `check` is exported from `packages/core/src/index.ts` (import smoke test).

**Unit tests** (`packages/cli/test/check.test.ts`):
- One example per CLI branch: `--json`, hook message with/without `NO_COLOR`, `--demo`, `--fixtures`, `--now`, each exit code (0/1/2), each error path (exit 3), and that `seance` still runs.

**Unit/integration tests** (`packages/cli/test/demoBuild.test.ts`):
- Running the builder against a temp copy of 2–3 `demo/fixtures/registry` files (including one without an `npm__`/`pypi__` prefix) writes exactly the expected `demo/verdicts/*.json` files with the expected ecosystem/name and skips the unprefixed one.

**Unit test** for the snooper fixture:
- Loading `npm__demo-snooper-lib.json` through `registryProvider` in offline mode produces `registry.young` and `registry.low_downloads`, and no install-script-related signal (that belongs to the Eye fixture, not this file).

**Property tests** (fast-check, `packages/core/test/check.property.test.ts`, minimum 100 runs each):

```ts
// Feature: s3a-check, Property 1: check never throws, even if providers reject or hang
// Feature: s3a-check, Property 2: Verdict contains exactly the providers' signals in order
// Feature: s3a-check, Property 3: registry failure is never ALLOW
// Feature: s3a-check, Property 4: Verdict.package equals ref
```

Fake providers are generated with `fc.record`/`fc.constantFrom` over `{ behavior: 'resolve' | 'reject' | 'hang', signals: Signal[] }`, using `vi.useFakeTimers()` so "hang" providers and the deadline race are deterministic and fast to run. Property 5 (no pending timer) is implemented in the same fake-timer harness: after `await check(...)` resolves (advancing fake timers as needed), assert `vi.getTimerCount() === 0`.
