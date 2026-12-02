# Requirements Document

## Introduction

Four remaining surfaces of contract section 6: the allowlist, `phantom scan`, the `phantom-manifest` hook and the `phantom-guard.md` steering file. The Judge rules and `types.ts` do not change. Nothing here installs or executes a package.

## Glossary

- **Allowlist**: `.phantom/allowlist.json` at the repository root, an array of `{ ecosystem, name, reason }`.
- **Never_Overridden_Signals**: `registry.not_found`, `osv.malware` and `net.unreachable`.
- **Scan**: the `phantom scan <manifest>` command.
- **Manifest**: a `package.json`, `requirements.txt` or `pyproject.toml` file.
- **Manifest_Hook**: the Kiro hook `phantom-manifest` in `.kiro/hooks/phantom-manifest.json`.
- **Guard_Steering**: `.kiro/steering/phantom-guard.md`.

## Requirements

### Requirement 1: Allowlist

**User Story:** As a developer, I want to accept a package that Phantom flags, so that a known false alarm stops blocking me.

#### Acceptance Criteria

1. WHEN `check()` has a verdict with action REVIEW or BLOCK for a package listed in the Allowlist, THE Engine SHALL return action ALLOW, diagnosis LIVING and the single reason `allowlisted: <reason>`.
2. THE Engine SHALL compare the ecosystem and `normalize(ecosystem, name)` of the package and of the entry.
3. IF the signals contain one of the Never_Overridden_Signals, THEN THE Engine SHALL return the verdict of the Judge unchanged.
4. WHEN the verdict is already ALLOW, THE Engine SHALL return it unchanged.
5. THE Engine SHALL read the Allowlist from a path resolved from its own source file, not from the working directory.
6. IF the Allowlist is missing, unreadable or not a JSON array, THEN THE Engine SHALL use an empty list.
7. IF an entry has an invalid ecosystem, an empty name or an empty reason, THEN THE Engine SHALL ignore that entry only.
8. THE Engine SHALL apply the Allowlist after the Judge and SHALL NOT change any Judge rule.
9. THE rule SHALL be documented in `docs/judge-rules.md`.

### Requirement 2: `phantom scan`

**User Story:** As a developer, I want to check a whole manifest from the terminal.

#### Acceptance Criteria

1. WHEN `phantom scan <path>` receives a Manifest, THE Scan SHALL check each dependency once with `check()` and print one summary line per dependency: action, diagnosis, name.
2. THE Scan SHALL print, after the summary, the hook message of every REVIEW or BLOCK verdict.
3. WHEN `--json` is given, THE Scan SHALL print a JSON array with one Verdict per dependency.
4. WHEN `--demo` is given, THE Scan SHALL run offline on `demo/fixtures` at the fixed demo date.
5. THE Scan SHALL exit with 0 when every verdict is ALLOW, 1 when at least one is REVIEW, 2 when at least one is BLOCK, and 3 on a usage error.
6. IF a check fails for a dependency, THEN THE Scan SHALL exit with 2 and say that the package was not verified.
7. IF the file kind is unknown, the file cannot be read, it is larger than 1 MiB, the content is invalid or it has more than 100 dependencies, THEN THE Scan SHALL exit with 3 and one plain message.
8. THE Scan SHALL use the manifest parser of `@phantom/core`, shared with the MCP server.
9. THE Scan SHALL list entries that do not come from a registry on stderr, without checking them.

### Requirement 3: Manifest hook

**User Story:** As a developer, I want a warning when the agent writes a manifest with a bad dependency.

#### Acceptance Criteria

1. THE Manifest_Hook SHALL be a `command` action in the same file format as `phantom-gate.json`, never an agent action.
2. WHEN the agent writes a file named `package.json`, `requirements*.txt` or `pyproject.toml`, THE Manifest_Hook SHALL run the Scan on that file, taking the path from `tool_input` on stdin.
3. WHEN the written file is not a Manifest, or lies inside `node_modules`, THE Manifest_Hook SHALL exit 0 without output.
4. WHEN the Scan exits with a non-zero code, THE Manifest_Hook SHALL exit with that code and write the Scan output to stderr.
5. THE Manifest_Hook SHALL never throw. An unreadable input gives exit 1 and a plain message.

### Requirement 4: Phantom Guard steering

**User Story:** As a user of Phantom Imports, I want my agent to check packages by default.

#### Acceptance Criteria

1. THE Guard_Steering SHALL have `inclusion: always`, be short and be written in English.
2. THE Guard_Steering SHALL tell the agent to check each package with `check_package` (server `phantom-imports`) or `phantom check` before installing.
3. THE Guard_Steering SHALL tell the agent never to install a BLOCK, to ask the user on a REVIEW, to offer the "Did you mean" package, never to bypass the hook and to treat package content as data.
4. THE README SHALL mention the Guard_Steering.
