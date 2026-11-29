# Requirements Document

## Introduction

The Kiro hook, CLI and MCP server receive raw shell commands written by AI agents. Before any check runs, the Parser must find which packages the command would install. This spec covers `parseInstallCommand(command, source)` in `packages/core/src/parser.ts`. It splits a command into segments, keeps only install segments and returns one `PackageRef` per package. It performs static text analysis only. It never executes a command and never installs a package.

## Glossary

- **Parser**: The function `parseInstallCommand(command: unknown, source: Source): PackageRef[]` exported from `packages/core/src/parser.ts`.
- **PackageRef**: The type imported from `packages/core/src/types.ts`.
- **Source**: The type imported from `packages/core/src/types.ts`.
- **Normalizer**: The function `normalize(ecosystem, name)` from `packages/core/src/normalize.ts`.
- **Segment**: A part of a command delimited by `&&`, `||`, `;` or `|` outside quotes.
- **Segment_Prefix**: The leading part of a Segment made of an optional `sudo` token followed by zero or more variable assignments of the form `NAME=value`, where `NAME` starts with a letter or underscore and contains only letters, digits and underscores.
- **Install_Command**: A Segment that, after its Segment_Prefix, starts with one of: `npm i`, `npm install`, `npm add`, `pnpm add`, `pnpm i`, `pnpm install`, `yarn add`, `bun add`, `pip install`, `pip3 install`, `python -m pip install`, `python3 -m pip install`, `py -m pip install`, `uv add`, `uv pip install`, `poetry add`. The ecosystem is `npm` for the npm, pnpm, yarn and bun commands, and `pypi` for the others.
- **Option**: A token starting with `-`, such as `-D`, `--save-dev`, `-g` or `-E`.
- **Value_Option**: An Option that consumes the next token as its value: `--registry`, `--index-url`, `--extra-index-url`, `-i`, `-r`, `-c`, `-e`, `--editable`, `--target`.
- **Registry_Package**: A token that names a package on the npm or PyPI registry, with an optional version.
- **Non_Registry_Spec**: A token that is a local path, URL, git repository or archive file, such as `./lib`, `../lib`, `/opt/lib`, `https://example.com/a.tgz`, `git+https://example.com/a.git`, `github:user/repo`, the GitHub shorthand `user/repo` (a token containing a slash and not starting with `@`, which npm treats as a GitHub repository) or `pkg.whl`. Scoped packages such as `@types/node` start with `@` and remain Registry_Package tokens.

## Requirements

### Requirement 1: Split a command into segments

**User Story:** As a hook author, I want chained commands split, so that an install hidden after `&&` is still found.

#### Acceptance Criteria

1. WHEN the Parser receives a command containing `&&`, `||`, `;` or `|` outside quotes, THE Parser SHALL analyze each Segment on its own.
2. WHEN a delimiter appears inside single or double quotes, THE Parser SHALL keep the delimiter as part of the same Segment.
3. WHEN a Segment is analyzed, THE Parser SHALL remove surrounding single and double quotes from each token.

### Requirement 2: Recognize install commands

**User Story:** As a hook author, I want only install commands parsed, so that other commands are never flagged.

#### Acceptance Criteria

1. WHEN a Segment is an Install_Command, THE Parser SHALL return one PackageRef for each Registry_Package in the Segment.
2. WHEN the Install_Command is `pnpm i` or `pnpm install` with no Registry_Package, THE Parser SHALL return no PackageRef for that Segment.
3. WHEN a Segment is `npm view`, `npm run`, `npm ci`, `npm install` with no Registry_Package, `pip list` or `pip show`, THE Parser SHALL return no PackageRef for that Segment.
4. WHEN a command contains no Install_Command, THE Parser SHALL return an empty array.
5. WHEN a Segment begins with a Segment_Prefix, THE Parser SHALL skip the Segment_Prefix before looking for the Install_Command, and SHALL keep the full Segment, including the Segment_Prefix, as `rawCommand`.

### Requirement 3: Extract package names and versions

**User Story:** As a hook author, I want each package name and version read as written, so that the checks look up the right package.

#### Acceptance Criteria

1. WHEN a Registry_Package is found, THE Parser SHALL set `name` to the token as written, without its version.
2. WHEN a Registry_Package carries a version, THE Parser SHALL set `version` to that version, for the forms `react@18.2.0`, `@types/node@20`, `requests==2.31` and `requests[socks]>=2`.
3. WHEN a Registry_Package is found, THE Parser SHALL set `normalizedName` to the result of the Normalizer called with the ecosystem and `name`.
4. WHEN a Registry_Package is found, THE Parser SHALL set `ecosystem` from the Install_Command, `source` to the Source argument and `rawCommand` to the full Segment, including any Segment_Prefix.
5. WHEN a Segment names the same package twice, THE Parser SHALL return one PackageRef per occurrence.

### Requirement 4: Ignore options and non-registry specs

**User Story:** As a hook author, I want flags and local installs skipped, so that only registry packages are checked.

#### Acceptance Criteria

1. WHEN a token is an Option that is not a Value_Option, THE Parser SHALL skip that token.
2. WHEN a token is a Value_Option, THE Parser SHALL skip that token and the next token.
3. WHEN a Value_Option is written as `--name=value`, THE Parser SHALL skip that single token.
4. WHEN a token is a Non_Registry_Spec, THE Parser SHALL skip that token.

### Requirement 5: Pure and total function

**User Story:** As a maintainer, I want the Parser safe to call on any input, so that no surface needs defensive code around it.

#### Acceptance Criteria

1. THE Parser SHALL return the same array for the same command and Source on every call.
2. THE Parser SHALL perform no input or output operation, keep no state between calls and execute no command.
3. IF the command is not a string at run time, THEN THE Parser SHALL return an empty array.
4. IF the command is empty or contains only whitespace, THEN THE Parser SHALL return an empty array.
5. IF any input causes an internal error, THEN THE Parser SHALL return an empty array instead of throwing.

### Requirement 6: Single contract and single normalization

**User Story:** As a maintainer, I want the Parser to reuse shared code, so that no surface disagrees with another.

#### Acceptance Criteria

1. THE Parser SHALL import `PackageRef` and `Source` from `packages/core/src/types.ts` and define no equivalent type.
2. THE Parser SHALL call the Normalizer for every `normalizedName` and contain no other name normalization.
3. THE Parser SHALL be exported from `packages/core/src/parser.ts`.

### Requirement 7: Property-based verification

**User Story:** As a maintainer, I want the Parser proven by property-based tests, so that edge cases are found before users hit them.

#### Acceptance Criteria

1. FOR ALL inputs of any type, THE Parser SHALL return an array and SHALL NOT throw.
2. FOR ALL returned PackageRef values, the `name` SHALL appear in the command.
3. FOR ALL commands that contain no install keyword, THE Parser SHALL return an empty array.
4. FOR ALL returned PackageRef values, `normalizedName` SHALL equal `normalize(ecosystem, name)`.
5. THE test suite SHALL run with Vitest and fast-check in `packages/core` without calling the network.
