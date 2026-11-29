# Implementation Plan: s1-parser

## Overview

Implement `parseInstallCommand(command: unknown, source: Source): PackageRef[]` in `packages/core/src/parser.ts` (TypeScript, strict). The work goes bottom-up: segmentation and command matching, then token classification and reference building, then the orchestrator, the public export and the property tests. The parser only does static text analysis: no I/O, no network, no execution. `PackageRef`, `Source` and `Ecosystem` are imported from `./types.js`, and every `normalizedName` comes from the shared `normalize` in `./normalize.js`. Tests use Vitest and fast-check in `packages/core` and need no fixtures. A task is done only when `pnpm test` and `pnpm lint` pass.

## Tasks

- [x] 1. Segmentation and install-command matching
  - [x] 1.1 Implement `splitSegments` and `tokenize` in `packages/core/src/parser.ts`
    - `splitSegments`: quote-aware scan, split on `&&`, `||`, `;`, `|` outside single or double quotes, return raw segment strings
    - `tokenize`: split on whitespace outside quotes and strip one layer of matching quotes per token
    - Import types only from `./types.js`; define no local equivalents
    - _Requirements: 1.1, 1.2, 1.3, 6.1_

  - [x] 1.2 Implement `skipSegmentPrefix` and `matchInstallCommand`
    - `skipSegmentPrefix`: drop an optional single `sudo`, then zero or more `NAME=value` tokens where `NAME` matches `/^[A-Za-z_][A-Za-z0-9_]*$/`; never drop tokens starting with `-`
    - `matchInstallCommand`: fixed table of npm-family and pypi-family commands, longest entry first, return `{ ecosystem, rest }` or `null`
    - Return `null` for `npm view`, `npm run`, `npm ci`, `pip list`, `pip show` and any non-install segment
    - _Requirements: 2.1, 2.3, 2.4, 2.5_

  - [x] 1.3 Write unit tests in `packages/core/test/parser.test.ts`
    - Every `Install_Command` form, including `python3 -m pip install` and `py -m pip install`
    - Quoted delimiters such as `npm install "a;b"` and quote stripping
    - Prefix cases: `sudo npm install react`, `NODE_ENV=production npm install react`, `FOO=1 npm view react` returns no match, `1FOO=x` is not skipped
    - _Requirements: 1.1, 1.2, 1.3, 2.3, 2.4, 2.5_

- [x] 2. Token classification and reference building
  - [x] 2.1 Implement `classifyToken` in `packages/core/src/parser.ts`
    - Return `skip`, `skip-with-next`, `non-registry` or `package`
    - Value_Option list: `--registry`, `--index-url`, `--extra-index-url`, `-i`, `-r`, `-c`, `-e`, `--editable`, `--target`; the `--name=value` form is a single `skip`
    - Non_Registry_Spec checks: starts with `.`, `/` or `~`; URL scheme; `git+`; `github:`; contains `/` and does not start with `@`; archive or wheel extension
    - Keep `Classification` private to the module
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [x] 2.2 Implement `splitNameAndVersion` and `buildRef`
    - npm: scoped names use the `@` after the first `/` as separator, otherwise the first `@`
    - pypi: separator is the first of `[`, `==`, `>=`, `<=`, `~=`, `!=`, `<`, `>`; extras are dropped from `name` and are not a version
    - `buildRef` sets `normalizedName` by calling the shared `normalize(ecosystem, name)`; write no other normalization; leave `intent` undefined
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 6.2_

  - [x] 2.3 Write unit tests for classification and splitting in `packages/core/test/parser.test.ts`
    - Version forms: `react@18.2.0`, `@types/node@20`, `requests==2.31`, `requests[socks]>=2`
    - Options, Value_Options, the fused `--registry=https://x` form, and each Non_Registry_Spec kind (`./lib`, URL, `git+https://...`, `github:user/repo`, `user/repo`, `pkg.whl`) while `@types/node` stays a package
    - _Requirements: 3.1, 3.2, 4.1, 4.2, 4.3, 4.4_

- [x] 3. Orchestrator, public export and property verification
  - [x] 3.1 Implement and export `parseInstallCommand`
    - Return `[]` for non-string or whitespace-only input; wrap the pipeline in a single `try/catch` that returns `[]` on any error; do not log the command
    - For each segment: tokenize, skip prefix, match, walk `rest` with `classifyToken`, and build one ref per `package` token (one per occurrence), with `rawCommand` set to the full segment including the prefix
    - Re-export from `packages/core/src/index.ts`
    - _Requirements: 2.1, 2.2, 3.4, 3.5, 5.1, 5.2, 5.3, 5.4, 5.5, 6.1, 6.2, 6.3_

  - [x] 3.2 Write end-to-end unit tests for `parseInstallCommand` in `packages/core/test/parser.test.ts`
    - Chained commands (`a && npm i x | y`), `npm install` and `pnpm i` with no package return `[]`, duplicate packages return two refs, `rawCommand` keeps `sudo` and assignments
    - Non-string inputs (`null`, `undefined`, number, object, array, symbol) and empty or whitespace input
    - _Requirements: 1.1, 2.2, 2.5, 3.5, 5.3, 5.4, 5.5_

  - [x] 3.3 Write the structured command generator in `packages/core/test/parser.generators.ts`
    - Compose a segment from independent units: optional Segment_Prefix, an Install_Command from the fixed table, Registry_Package tokens (scoped and unscoped, with and without versions), Option units, Value_Option units (option plus its own non-package value as one two-token unit, or a one-token `--name=value` unit) and Non_Registry_Spec tokens
    - Shuffle units, never single tokens; return the segment, the expected package list in order and the expected `rawCommand`
    - Add a generator for command strings with no install keyword
    - _Requirements: 7.5_

  - [x] 3.4 Write property test for totality
    - **Property 1: Total and non-throwing**
    - Use `fc.anything()` for `command` and arbitrary values for `source`; assert an array is returned and nothing throws
    - **Validates: Requirements 5.3, 5.5, 7.1**

  - [x] 3.5 Write property test for names coming from the command
    - **Property 2: Returned names come from the command**
    - Every returned `name` is a substring of the input command
    - **Validates: Requirements 3.1, 7.2**

  - [x] 3.6 Write property test for no install keyword
    - **Property 3: No install keyword means no results**
    - Commands built only from non-install segments return `[]`
    - **Validates: Requirements 2.4, 7.3**

  - [x] 3.7 Write property test for shared normalization
    - **Property 4: Normalized name matches the shared Normalizer**
    - Every returned `normalizedName` equals `normalize(ecosystem, name)`
    - **Validates: Requirements 3.3, 6.2, 7.4**

  - [x] 3.8 Write property test for result count and order
    - **Property 5: Result count matches registry-package occurrences**
    - Use the structured generator; the result has the expected packages in the same order, repeats included
    - **Validates: Requirements 2.1, 3.5, 4.1, 4.2, 4.3**

  - [x] 3.9 Write property test for non-registry specs
    - **Property 6: Non-registry specs never produce a reference**
    - No returned `name` equals a Non_Registry_Spec token placed in the segment
    - **Validates: Requirements 4.4**

  - [x] 3.10 Write property test for ecosystem, source and rawCommand
    - **Property 7: Ecosystem, source and rawCommand are set correctly**
    - `ecosystem` matches the command family, `source` equals the argument, `rawCommand` equals the full segment including the prefix
    - **Validates: Requirements 2.5, 3.4**

  - [x] 3.11 Write property test for determinism
    - **Property 8: Determinism**
    - Two calls with the same arguments return deep-equal arrays
    - **Validates: Requirements 5.1**

- [ ] 4. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm lint`; both must pass.

## Notes

- Tasks marked with `*` are optional per the spec workflow and can be skipped for a faster MVP. The steering rule that a task is done only when `pnpm test` and `pnpm lint` pass still applies to whatever is implemented.
- Each property test file carries a tag comment such as `// Feature: s1-parser, Property 4: normalizedName equals normalize(ecosystem, name)` and runs at least 100 iterations.
- No test calls the network. The parser has no I/O, so no fixtures are needed.
- The parser never executes or installs anything it parses.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["3.1"] },
    { "id": 6, "tasks": ["3.2", "3.3"] },
    { "id": 7, "tasks": ["3.4"] },
    { "id": 8, "tasks": ["3.5"] },
    { "id": 9, "tasks": ["3.6"] },
    { "id": 10, "tasks": ["3.7"] },
    { "id": 11, "tasks": ["3.8"] },
    { "id": 12, "tasks": ["3.9"] },
    { "id": 13, "tasks": ["3.10"] },
    { "id": 14, "tasks": ["3.11"] },
    { "id": 15, "tasks": ["4"] }
  ]
}
```
