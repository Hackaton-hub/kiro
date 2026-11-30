# Requirements Document

## Introduction

S3a connects the eight signal providers to the Judge through one `check` function in `packages/core`, exposes it as the `phantom check` CLI command, adds a `demo:build` script that pre-computes demo verdicts for the web page, and adds one registry fixture. All verdict logic stays in the Judge. `check` only gathers signals.

## Glossary

- **Check**: The `check` function in `packages/core/src/check.ts`.
- **Judge**: The `judge` function in `packages/core/src/judge.ts`.
- **Provider_List**: The ordered list registryProvider, osvProvider, nameProvider, grimoireProvider, ledgerProvider, clockProvider, mediumProvider, eyeProvider.
- **Deadline**: 2 × `ctx.timeoutMs` milliseconds, counted from the start of a provider call.
- **CLI**: The `phantom check` command in `packages/cli/src/index.ts`.
- **Hook_Message**: The message of at most 5 lines defined in the design-theme steering, section "Hook message".
- **Demo_Builder**: The script behind the root `demo:build` script.
- **Registry_Fixture**: A file `demo/fixtures/registry/<ecosystem>__<name>.json`.

## Requirements

### Requirement 1: Check function

**User Story:** As a developer of any surface, I want one function that runs every provider and returns a verdict, so that no surface reimplements a check.

#### Acceptance Criteria

1. WHEN Check is called with a PackageRef and a CheckContext, THE Check SHALL run all providers of the Provider_List in parallel.
2. WHEN all providers have settled, THE Check SHALL concatenate their signals in Provider_List order and call the Judge with the PackageRef, the signals and the CheckContext.
3. THE Check SHALL return the Verdict produced by the Judge without modifying it.
4. WHERE the caller passes `options.providers`, THE Check SHALL use that list in place of the Provider_List.
5. IF a provider rejects or does not settle within the Deadline, THEN THE Check SHALL treat that provider as contributing no signal.
6. IF registryProvider rejects or does not settle within the Deadline, THEN THE Check SHALL contribute one `net.unreachable` signal of strength "strong" with at least one Evidence item in place of the registryProvider signals.
7. IF any error occurs inside Check, THEN THE Check SHALL return a Verdict from the Judge and SHALL NOT throw.
8. THE Check SHALL be exported from `packages/core/src/index.ts`.

### Requirement 2: CLI command

**User Story:** As a developer, I want `phantom check` in my terminal, so that I can verify a package before installing it.

#### Acceptance Criteria

1. WHEN the user runs `phantom check <npm|pypi> <spec>` with `<spec>` as either `name` or `name@version` for npm, and either `name` or `name==version` for pypi, THE CLI SHALL build a PackageRef with `splitNameAndVersion`, `normalize` and source "cli", and call Check.
2. WHERE the `--json` flag is present, THE CLI SHALL print the Verdict as JSON on stdout.
3. WHERE the `--json` flag is absent, THE CLI SHALL print the Hook_Message for the Verdict, with colors disabled when `NO_COLOR` is set.
4. WHERE the `--demo` flag is present, THE CLI SHALL set `ctx.offline` to true and use `demo/fixtures` as the fixtures directory, unless the `--fixtures` option is also present, in which case the `--fixtures` folder takes precedence.
5. WHERE the `--fixtures <folder>` option is present, THE CLI SHALL use that folder as `ctx.fixturesDir`.
6. WHERE the `--now <iso>` option is present, THE CLI SHALL set `ctx.now` to that date.
7. WHEN Check returns, THE CLI SHALL exit with code 0 for ALLOW, 1 for REVIEW and 2 for BLOCK.
8. IF the ecosystem is not `npm` or `pypi`, the spec is empty, `--now` is not a valid ISO date, or an option is unknown or lacks its value, THEN THE CLI SHALL print one usage line on stderr and exit with code 3.
9. THE CLI SHALL keep the existing `seance` command working.

### Requirement 3: Demo verdict build

**User Story:** As a web page maintainer, I want pre-computed verdicts for demo fixtures, so that the page works with no network call.

#### Acceptance Criteria

1. THE root `package.json` SHALL define a script `demo:build` that runs the Demo_Builder.
2. WHEN `demo:build` runs, THE Demo_Builder SHALL, for each Registry_Fixture named `<ecosystem>__<name>.json`, call Check with source "web", `ctx.offline` true, `ctx.now` equal to 2026-11-30T00:00:00Z and `demo/fixtures` as fixtures directory.
3. WHEN Check returns, THE Demo_Builder SHALL write the Verdict as JSON to `demo/verdicts/<ecosystem>__<name>.json`.
4. THE Demo_Builder SHALL ignore files in `demo/fixtures/registry` whose name has no `<ecosystem>__` prefix of npm or pypi.
5. THE root `test`, `lint` and `demo` scripts SHALL NOT run Demo_Builder.

### Requirement 4: Snooper registry fixture

**User Story:** As a demo author, I want a registry fixture for `demo-snooper-lib`, so that the Eye fixture of the same name has a matching registry entry.

#### Acceptance Criteria

1. THE file `demo/fixtures/registry/npm__demo-snooper-lib.json` SHALL describe an npm package created within 7 days before 2026-11-30T00:00:00Z.
2. THE file SHALL declare a `weeklyDownloads` value below 100.
3. THE file SHALL declare no install script and no code content.
4. THE file SHALL follow the structure of the existing `npm__demo-possessed-lib.json` fixture.

### Requirement 5: Judge rule 5, registry unreachable

**User Story:** As a developer, I want an unverifiable package to be flagged for review, so that a network failure never lets a package through as safe.

#### Acceptance Criteria

1. WHEN the signals contain a `net.unreachable` signal with organ `registry`, THE Judge SHALL return action REVIEW and diagnosis FOG.
2. WHEN THE Judge applies rule 5, THE Judge SHALL set a headline of at most 80 characters and at least one plain-English reason.
3. WHEN the signals contain both a `registry.not_found` signal and a `net.unreachable` signal with organ `registry`, THE Judge SHALL apply rule 1 and return action BLOCK and diagnosis GHOST.
