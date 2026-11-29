# Design Document

## Overview

`parseInstallCommand(command: unknown, source: Source): PackageRef[]` is a pure, synchronous function in `packages/core/src/parser.ts`. It turns a raw shell command string into zero or more `PackageRef` values by static text analysis. It never executes anything, never touches the network or disk, and never throws: any input it cannot make sense of yields `[]`.

The function has three jobs, done in order:

1. Split the command into independently-analyzed segments.
2. Decide, per segment, whether it is an `Install_Command` (after skipping any `Segment_Prefix`) and which ecosystem it belongs to.
3. Walk the remaining tokens of a matched segment, classify each one (option, value-option, non-registry spec, registry package), and build one `PackageRef` per registry package found.

## Architecture

```mermaid
flowchart LR
    A[command: unknown] --> B{typeof === 'string'?}
    B -- no --> Z[return []]
    B -- yes --> C[splitSegments]
    C --> D[for each segment]
    D --> P[skipSegmentPrefix]
    P --> E[matchInstallCommand]
    E -- no match --> D
    E -- match: ecosystem, rest tokens --> F[classifyTokens]
    F --> G[buildRefs]
    G --> H[collect PackageRef[]]
    H --> Z2[return PackageRef array]
```

The pipeline is a straight-line composition of small pure functions, each independently unit- and property-tested. `parseInstallCommand` itself is a thin orchestrator wrapped in a single `try/catch` that guarantees Requirement 5 (never throws) regardless of bugs deeper in the pipeline.

## Components and Interfaces

All functions live in `packages/core/src/parser.ts` unless noted. None perform I/O, none keep state between calls.

### 1. `splitSegments(command: string): string[]`

Splits on `&&`, `||`, `;` and `|` when they occur outside single or double quotes. A small quote-aware scanner walks the string character by character, tracking whether it is inside a quote, and only treats a delimiter as a split point when outside any quote (Requirement 1.1, 1.2). Returns the raw segment substrings (quotes still in place; quote-stripping happens at the token level, not here, so `rawCommand` can later hold the untouched segment).

### 2. `tokenize(segment: string): string[]`

Splits a segment on whitespace outside quotes and strips one layer of matching surrounding single or double quotes from each resulting token (Requirement 1.3). A minimal hand-written scanner is enough; no shell-parsing library is introduced, consistent with "static text analysis only".

### 3. `skipSegmentPrefix(tokens: string[]): string[]`

Drops the `Segment_Prefix` from the front of a tokenized segment: an optional single `sudo` token, then zero or more tokens of the form `NAME=value`, where `NAME` matches `/^[A-Za-z_][A-Za-z0-9_]*$/` (Requirement 2.5). It returns the remaining tokens. It only affects matching: the caller keeps the original, unmodified segment string as `rawCommand`, so the prefix stays in `rawCommand` (Requirements 2.5, 3.4). A token such as `--registry=https://x` is not a prefix assignment because it starts with `-`, and a package token such as `react@18` contains no `=` before a valid `NAME` match, so neither is dropped by mistake.

### 4. `matchInstallCommand(tokens: string[]): { ecosystem: Ecosystem; rest: string[] } | null`

Receives the tokens returned by `skipSegmentPrefix` and looks at their leading tokens against the fixed `Install_Command` table from the requirements glossary: `npm i`, `npm install`, `npm add`, `pnpm add`, `pnpm i`, `pnpm install`, `yarn add`, `bun add` (ecosystem `npm`), and `pip install`, `pip3 install`, `python -m pip install`, `python3 -m pip install`, `py -m pip install`, `uv add`, `uv pip install`, `poetry add` (ecosystem `pypi`). Longer entries are tried before shorter ones, so `uv pip install` is never read as `uv` plus something else. Returns `null` for anything else, including `npm view`, `npm run`, `npm ci`, `pip list`, `pip show` (Requirement 2.3) and any segment with no matching command (Requirement 2.4). On a match it returns the ecosystem (`npm` or `pypi`) and the remaining tokens to classify.

### 5. `classifyToken(token: string, nextToken: string | undefined): Classification`

A pure function returning one of: `{ kind: 'skip' }` (plain Option, Requirement 4.1), `{ kind: 'skip-with-next' }` (Value_Option consuming the next token, Requirement 4.2 and 4.3 for the `--name=value` form, which is a single `skip` since the value is fused into the same token), `{ kind: 'non-registry' }` (Requirement 4.4), or `{ kind: 'package' }`. Classification is table-driven against the `Value_Option` list (`--registry`, `--index-url`, `--extra-index-url`, `-i`, `-r`, `-c`, `-e`, `--editable`, `--target`) and a set of structural checks for Non_Registry_Spec (starts with `.`, `/`, `~`; matches a URL scheme; starts with `git+`; starts with `github:`; contains a `/` and does not start with `@`; ends in a known archive/wheel extension).

### 6. `splitNameAndVersion(token: string, ecosystem: Ecosystem): { name: string; version?: string }`

Per-ecosystem split of a package token into `name` and optional `version` (Requirement 3.1, 3.2):
- npm: if the token starts with `@`, the version separator is the `@` after the first `/`; otherwise it is the first `@`. No `@` found means no version.
- pypi: the version/extras separator is the first occurrence of `[`, `==`, `>=`, `<=`, `~=`, `!=`, `<` or `>`. The `name` is the substring before it (extras such as `[socks]` are dropped from `name`, matching how `normalize` already strips them); the `version` is the remainder starting at the matched operator (not including `[...]` extras, which are not a version).

### 7. `buildRef(name: string, version: string | undefined, ecosystem: Ecosystem, source: Source, rawCommand: string): PackageRef`

Builds one `PackageRef`, setting `normalizedName: normalize(ecosystem, name)` by calling the single shared `normalize` from `core/src/normalize.ts` (Requirement 3.3, 6.2). No local normalization logic is written here or anywhere else in the parser.

### 8. `parseInstallCommand(command: unknown, source: Source): PackageRef[]`

Orchestrates the above:

```
if typeof command !== 'string' -> return []
trim; if empty -> return []
try:
  segments = splitSegments(command)
  for each segment:
    tokens = tokenize(segment)
    match = matchInstallCommand(skipSegmentPrefix(tokens))
    if match is null: continue
    walk match.rest, using classifyToken, skipping per its Classification,
    and for each 'package' token call splitNameAndVersion + buildRef(..., rawCommand = segment)   // full segment, prefix included
  return the collected PackageRef[]
catch:
  return []
```

The outer `try/catch` is the single enforcement point for "any internal error returns `[]`, never throws" (Requirement 5.5), so inner helpers are free to be written straightforwardly without defensive code duplicated at every level.

### Module boundaries

- `parser.ts` imports `PackageRef`, `Source`, `Ecosystem` from `./types.js` only — no redefinition (Requirement 6.1).
- `parser.ts` imports `normalize` from `./normalize.js` only — no other normalization code (Requirement 6.2).
- `parser.ts` is re-exported from `packages/core/src/index.ts` alongside the other public entry points (Requirement 6.3).

## Data Models

No new types are introduced. The parser consumes and produces only types already defined in `packages/core/src/types.ts`:

- Input: `command: unknown`, `source: Source`.
- Output: `PackageRef[]`, where each `PackageRef` has `ecosystem`, `name`, `normalizedName`, optional `version`, `source`, `rawCommand` set, and `intent` left `undefined` (not knowable from a raw command).

Internal-only shapes (`Classification`, the tuple returned by `matchInstallCommand`) are private to `parser.ts` and not exported, so they do not compete with the shared contract.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Total and non-throwing

*For any* value of any type passed as `command`, and *any* value passed as `source`, `parseInstallCommand` SHALL return an array and SHALL NOT throw.

**Validates: Requirements 5.3, 5.5, 7.1**

### Property 2: Returned names come from the command

*For any* command string and `Source`, *for all* `PackageRef` values in the result, the `name` field SHALL be a substring of the original command.

**Validates: Requirements 3.1, 7.2**

### Property 3: No install keyword means no results

*For any* command string built only from segments that do not start with a recognized `Install_Command` prefix, `parseInstallCommand` SHALL return an empty array.

**Validates: Requirements 2.4, 7.3**

### Property 4: Normalized name matches the shared Normalizer

*For any* command string and `Source`, *for all* `PackageRef` values in the result, `normalizedName` SHALL equal `normalize(ecosystem, name)`.

**Validates: Requirements 3.3, 6.2, 7.4**

### Property 5: Result count matches registry-package occurrences

*For any* Install_Command segment (with or without a Segment_Prefix) built by interleaving a known list of Registry_Package tokens (possibly with repeats) with Option units, Value_Option units (each option followed by its own value token) and Non_Registry_Spec tokens in any order, the number of `PackageRef` values returned for that segment SHALL equal the number of Registry_Package tokens placed in it, in the same order.

**Validates: Requirements 2.1, 3.5, 4.1, 4.2, 4.3**

### Property 6: Non-registry specs never produce a reference

*For any* command segment containing a mix of Registry_Package and Non_Registry_Spec tokens, no `PackageRef` in the result SHALL have a `name` equal to a Non_Registry_Spec token.

**Validates: Requirements 4.4**

### Property 7: Ecosystem, source and rawCommand are set correctly

*For any* command and `Source`, *for all* `PackageRef` values in the result, `ecosystem` SHALL match the family of the Install_Command that produced it (`npm` for npm/pnpm/yarn/bun, `pypi` for pip/uv/poetry, including `python3 -m pip` and `py -m pip`), `source` SHALL equal the `Source` argument, and `rawCommand` SHALL equal the full segment the reference came from, including any `Segment_Prefix`.

**Validates: Requirements 2.5, 3.4**

### Property 8: Determinism

*For any* command and `Source`, calling `parseInstallCommand` twice with the same arguments SHALL produce deep-equal arrays.

**Validates: Requirements 5.1**

## Error Handling

- Non-string `command` (any type, including `null`, `undefined`, numbers, objects, arrays, symbols): short-circuit to `[]` before any parsing (Requirement 5.3).
- Empty or whitespace-only `command`: short-circuit to `[]` (Requirement 5.4).
- Any exception thrown by an inner helper (malformed quoting, unexpected token shapes, etc.): caught by the single `try/catch` in `parseInstallCommand` and converted to `[]` (Requirement 5.5). No signal, no logging of the raw command (it may contain secrets as part of flags/URLs; nothing is persisted or printed by this module).
- Unknown install-like prefixes that do not exactly match the fixed table (e.g. a typo, a future package manager) are simply not recognized; they fall through to Requirement 2.4 behavior, never throw.

## Testing Strategy

**Unit tests** (Vitest) cover concrete examples and edge cases that are clearer as fixed inputs than as generators:
- Each `Install_Command` from the glossary, including `python3 -m pip install` and `py -m pip install` (ecosystem `pypi`), with zero, one and several packages.
- Segment_Prefix handling (Requirement 2.5): `sudo npm install react`, `NODE_ENV=production npm install react`, `sudo FOO=1 BAR=2 pip install requests` and `PIP_NO_CACHE_DIR=1 py -m pip install requests` each return the expected package, and `rawCommand` equals the full segment including `sudo` and the assignments. `FOO=1 npm view react` and `sudo ls` return `[]`. A token such as `1FOO=x` (invalid name) is not skipped as a prefix, so the segment is not matched.
- The exclusion list: `npm view`, `npm run`, `npm ci`, `npm install` with no package, `pip list`, `pip show`, `pnpm i`/`pnpm install` with no package (Requirement 2.2, 2.3).
- Each version syntax form: `react@18.2.0`, `@types/node@20`, `requests==2.31`, `requests[socks]>=2` (Requirement 3.2).
- The `--name=value` fused Value_Option form (Requirement 4.3).
- Quoted delimiters inside a single segment, e.g. `npm install "a;b"` (Requirement 1.2), and quote-stripping on tokens (Requirement 1.3).
- Non-string and empty/whitespace inputs (Requirement 5.3, 5.4).

**Property tests** (fast-check, ≥ 100 runs each) implement the eight properties above. Generators needed:
- `fc.anything()` for Property 1's `command` argument, plus a small `fc.oneof` over valid `Source` strings and arbitrary values for the `source` argument.
- A command-string generator built from `fc.string()` fragments for Property 2 and 3 (strings that deliberately avoid any Install_Command prefix for Property 3).
- A structured generator for Properties 5, 6, 7 and 8 that independently builds: an optional Segment_Prefix (`sudo`, then zero or more `NAME=value` assignments), an Install_Command (fixed table, including `python3 -m pip install` and `py -m pip install`), a list of Registry_Package tokens (npm- or pypi-shaped names, with and without versions, including scoped `@scope/name` forms), a list of Option/Value_Option tokens, and a list of Non_Registry_Spec tokens (relative/absolute paths, URLs, `git+` specs, `github:` specs, GitHub shorthand, archive/wheel filenames). The generator composes the segment from independent units and shuffles the units, never individual tokens:
  - A plain Option (no value) is one unit.
  - A Value_Option is always generated as a single two-token unit, the option immediately followed by its value token (for example `--registry https://r.example`). The value is never a Registry_Package. The `--name=value` form is a one-token unit.
  - Each Registry_Package and each Non_Registry_Spec is a one-token unit.

  Because the pair is never split, shuffling or mixing cannot place a Registry_Package right after a Value_Option and have it consumed as the value. The generator then reconstructs the expected package list and order from the Registry_Package units for assertions, and assigns the expected `rawCommand` as the full segment including the Segment_Prefix.

Each property test is tagged with a comment referencing its design property, for example:

```ts
// Feature: s1-parser, Property 4: normalizedName equals normalize(ecosystem, name)
```

No test calls the network or the real registries; the parser has no I/O to mock, so no fixtures are needed for this spec. Tests run via `pnpm test` in `packages/core`; `pnpm lint` must also pass before a task is considered done.
