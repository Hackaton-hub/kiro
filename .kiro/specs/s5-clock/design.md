# Design Document

## Overview

The Clock is a `SignalProvider` for the `clock` organ. It compares the creation date of a package with the training cutoff of the model that suggested it. A package created after that cutoff could not be in the model's training data, so the name was probably invented or registered later. The Clock emits one weak signal, `clock.born_after_cutoff`, and nothing else.

The Clock makes no network call. It needs two local inputs:

- `data/clock.json`: officially sourced cutoff dates per model.
- A Registry_Document read from `<ctx.fixturesDir>/registry/<ecosystem>__<normalizedName>.json`, which holds the creation date.

Decisions:

- The Clock never reads the registry over the network, whether `ctx.offline` is true or false. Without `ctx.fixturesDir` it has no creation date and returns `[]`. This is the same result in both modes, and `ctx.offline && !ctx.fixturesDir` is the required case from Requirement 5.3.
- The registry fixture file uses the wrapper shape shared by the other registry fixtures, `{ "status", "weeklyDownloads", "body": { "time": { "created" } } }`. The Clock reads `body.time.created` first and falls back to a top-level `time.created`, so a raw registry document also works.
- The fixture file name is built from `ref.normalizedName` only (Requirement 7.3). The same character sanitising as `fixturePath` in `packages/core/src/seance/existenceChecker.ts` is applied, so the Clock reuses `fixturePath` and does not define a second path rule.
- A missing signal is the safe default for the Clock. A weak signal can only push the Judge toward REVIEW, so staying silent never creates a favourable verdict by itself: the other organs still decide.
- `types.ts` is not changed. The Clock needs no new type outside the module.

## Architecture

```mermaid
flowchart LR
  Judge -->|collect ref ctx| Clock
  Clock --> ReadData[loadClockData]
  Clock --> ReadReg[readCreationDate]
  ReadData --> File1[(data/clock.json)]
  ReadReg --> File2[("fixturesDir/registry/eco__name.json")]
  Clock --> Select[selectRow]
  Clock --> Compare[isAfterCutoff]
  Compare --> Build[buildSignal]
  Build --> Judge
```

The module has small pure functions and two thin file readers. `collect` wires them together inside one `try/catch`.

```
collect(ref, ctx):
  try
    if ctx.fixturesDir is undefined: return []
    rows    = await loadClockData(path)          // [] on any problem
    if rows is empty: return []
    created = await readCreationDate(ref, ctx)   // undefined on any problem
    if created is undefined: return []
    row     = selectRow(rows, ctx.model)
    if not isAfterCutoff(created, row): return []
    return [buildSignal(ref, ctx, row, created)]
  catch
    return []
```

## Components and Interfaces

All code is in `packages/core/src/providers/clock.ts`. Types come from `../types.js`. The helpers below are exported for tests, except the reader functions that touch the file system.

```ts
import type { CheckContext, PackageRef, Signal, SignalProvider } from '../types.js';

export interface CutoffRow {
  model: string;
  provider: string;
  cutoff: string; // YYYY-MM
  source: string; // https URL on an official provider domain
}

export const DEFAULT_CLOCK_DATA_PATH = 'data/clock.json';

/** Returns the last instant (UTC) of a `YYYY-MM` month, or undefined when invalid. */
export function cutoffEnd(cutoff: string): Date | undefined;

/** Keeps only rows with four string fields and a valid `cutoff`. */
export function validRows(raw: unknown): CutoffRow[];

/** Exact model match, otherwise the row with the most recent cutoff. Rows must be non-empty. */
export function selectRow(rows: readonly CutoffRow[], model: string | undefined): CutoffRow;

/** True when `created` is strictly later than the end of the row's cutoff month. */
export function isAfterCutoff(created: Date, row: CutoffRow): boolean;

export function buildSignal(
  ref: PackageRef,
  ctx: CheckContext,
  row: CutoffRow,
  created: Date,
): Signal;

export interface ClockProviderOptions {
  /** Path to the Clock_Data file. Defaults to `data/clock.json`. Test hook. */
  clockDataPath?: string;
}

export function clockProviderFactory(options?: ClockProviderOptions): SignalProvider;
export const clockProvider: SignalProvider;
```

The factory name does not end in `Provider`, which matches the core smoke test convention used by `ledgerProviderFactory`.

### cutoffEnd

Accepts `^\d{4}-(0[1-9]|1[0-2])$` only. It returns `new Date(Date.UTC(year, month, 1) - 1)`, the last millisecond of the month. The creation date is compared against this instant, so a package created on the last day of the cutoff month is not flagged.

### validRows

Parses an unknown JSON value. A non-array gives `[]`. Each element must be an object with string `model`, `provider`, `cutoff` and `source`, and `cutoffEnd(cutoff)` must be defined. Other rows are ignored without error (Requirement 4.5).

### selectRow

1. If `model` is defined and a row has `row.model === model`, return it.
2. Otherwise return the row with the greatest `cutoff`. `YYYY-MM` strings sort correctly as text. Ties keep the first row in file order, which makes the result deterministic.

### readCreationDate

Reads `fixturePath(ctx.fixturesDir, ref.ecosystem, ref.normalizedName)`, parses the JSON, and takes `body.time.created` or `time.created`. The value must be a string that `new Date(value)` parses to a valid date. Anything else returns `undefined`. A missing file, malformed JSON or a wrong type all return `undefined`.

### buildSignal

```ts
{
  id: 'clock.born_after_cutoff',
  organ: 'clock',
  strength: 'weak',
  summary: `${ref.name} was created on ${day}, after the ${row.cutoff} training cutoff of ${row.model}.`,
  evidence: [
    { label: 'training cutoff', value: row.cutoff, source: row.source, observedAt },
    { label: 'first published', value: created.toISOString(), source: registryFixturePath, observedAt },
  ],
}
```

`day` is the first ten characters of `created.toISOString()`. `observedAt` is `ctx.now.toISOString()` on every Evidence item. The summary is one English sentence that names the package, the creation date and the cutoff month. The first Evidence item carries the official source URL of the Selected_Row. The second Evidence item cites the fixture path as its source.

## Data Models

### data/clock.json

```json
[
  {
    "model": "<model id>",
    "provider": "<provider name>",
    "cutoff": "2024-06",
    "source": "https://<official provider domain>/<page stating the cutoff>"
  }
]
```

Rules for the file (Requirement 6):

- Every row is sourced from an official provider page that states the cutoff. No row is guessed.
- A Seance_Model whose cutoff cannot be verified is left out. If none can be verified, the file still holds at least one verified row of another model, so a default exists.
- `data/clock.json` does not exist yet. Creating it needs a research step with real sources, which belongs in the tasks, not in this design.

### Registry fixtures

Under `demo/fixtures/registry/`, using the existing wrapper shape:

| File | `time.created` | Purpose |
|---|---|---|
| `npm__demo-clock-old.json` | before the fixture cutoff | empty result |
| `npm__demo-clock-new.json` | after the fixture cutoff | signal |
| `npm__demo-clock-no-created.json` | absent | empty result |
| `npm__demo-clock-bad-created.json` | `"not-a-date"` | empty result |

A Clock_Data fixture in `demo/fixtures/clock/clock.json` holds rows with known cutoffs, so tests do not depend on the real data file. Tests pass it through `clockDataPath`. Fixtures are harmless fake packages with `example.invalid` addresses.

## Error Handling

| Situation | Result |
|---|---|
| `ctx.fixturesDir` undefined (offline or not) | `[]` |
| Registry_Document missing, malformed or without a valid `time.created` | `[]` |
| Clock_Data missing, unreadable, malformed or without a valid row | `[]` |
| Row with an invalid `cutoff` | row ignored |
| `ctx.model` absent or unknown | most recent cutoff row |
| Any thrown error inside `collect` | `[]` |

`collect` never rejects. The timeout `ctx.timeoutMs` is not used because the Clock only reads small local files and makes no network call. The Clock never returns a signal that favours a package, so the fail-safe rule holds: missing data produces no signal, and the other organs and the Judge keep the final say.

## Testing Strategy

Tests live in `packages/core/test/providers/clock.test.ts` with Vitest and fast-check. They use only `demo/fixtures/` and never call the real network. Each property runs at least 100 iterations and carries the tag `Feature: s5-clock, Property N: <text>`.

Property tests generate rows and creation dates in memory and write temporary fixture directories under the OS temp dir, so no real file is needed. Unit tests cover:

- `clockProvider.organ` equals `clock` (Requirement 1.1).
- The four registry fixtures above, with the fixture Clock_Data.
- Missing Registry_Document, missing, empty and malformed Clock_Data (Requirements 4.1, 4.2, 4.4).
- A spy on `globalThis.fetch` that is never called, with `ctx.offline` both true and false (Requirement 5.1).
- `ctx.offline` true with no `fixturesDir` returns `[]` (Requirement 5.3).
- The lookup uses `ref.normalizedName`, not `ref.name` (Requirement 7.3).
- A schema check of `data/clock.json`: array, four string fields, `YYYY-MM`, `https` source, at least one row (Requirements 6.1, 6.3, 6.6).

Requirements 6.2, 6.4 and 6.5 need a human check against the official pages and are covered in review. Requirements 5.4, 7.1, 7.2 and 7.5 are covered by lint, typecheck and PR review.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection: the "later than" and "equal or earlier" criteria form one threshold property. The signal shape, the evidence content and the contract-only output are merged into one property. The three model selection criteria are one property. Parsing edge cases are folded into the never-throws property.

### Property 1: Cutoff threshold decides the signal

For any valid Cutoff_Row, any Package_Ref and any Creation_Date, `collect` returns exactly one signal when the Creation_Date is later than the last instant of the cutoff month, and returns an empty list when the Creation_Date is equal to or earlier than that instant.

**Validates: Requirements 1.3, 1.4**

### Property 2: Emitted signals are well formed and cite their source

For any emitted signal, `id` equals `clock.born_after_cutoff`, `organ` equals `clock`, `strength` equals `weak`, the signal has no verdict, action or diagnosis field, and `summary` contains the package name, the creation day and the cutoff month. For any such signal, `evidence` has at least one item, one item has `source` equal to the Selected_Row `source`, one item has `value` equal to the row `cutoff`, one item has `value` equal to the Creation_Date in ISO 8601 form, and every item has `observedAt` equal to `ctx.now.toISOString()`.

**Validates: Requirements 1.2, 1.5, 2.1, 2.2, 2.3, 2.4, 7.4**

### Property 3: Row selection

For any non-empty list of valid Cutoff_Rows and any `model` value, `selectRow` returns the row whose `model` equals the given model when one exists, and otherwise returns a row whose `cutoff` is not earlier than the `cutoff` of any other row. The result is always a member of the list.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 4: Cutoff validation

For any string, `cutoffEnd` returns a date if and only if the string matches `YYYY-MM` with a month from 01 to 12, and for any array of arbitrary JSON values, `validRows` returns only rows with four string fields and a valid `cutoff`.

**Validates: Requirements 4.5, 6.1**

### Property 5: Collect never throws and stays silent without reliable data

For any `time.created` value (including non-strings and unparseable strings), any `ctx.model` value and any Package_Ref, `collect` resolves without throwing. For any input where `time.created` is missing or cannot be parsed, or where `ctx.fixturesDir` is undefined, or where no valid Cutoff_Row exists, `collect` resolves to an empty list.

**Validates: Requirements 4.2, 4.3, 4.4, 4.6, 4.7, 5.3**
