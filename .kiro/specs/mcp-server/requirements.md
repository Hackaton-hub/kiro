# Requirements Document

## Introduction

The MCP server in `packages/mcp` lets an AI agent ask Phantom Imports about a package before installing it. It exposes three tools over stdio: `check_package`, `check_manifest` and `explain_verdict`. It only calls `check()` from `@phantom/core` and displays the result. It never decides a verdict, never installs a package and never executes one.

## Glossary

- **MCP_Server**: The stdio server started by `packages/mcp/src/server.ts`.
- **Verdict**: The type imported from `@phantom/core`. It is never redefined in `packages/mcp`.
- **Check_Function**: The `check(ref, ctx)` function of `@phantom/core`, injected into the tool handlers so tests never reach the network.
- **Demo_Mode**: Active when the environment variable `PHANTOM_DEMO` is exactly `"1"`.
- **Manifest_Kind**: One of `package.json`, `requirements.txt`, `pyproject.toml`.
- **Tool_Error**: An MCP tool result with `isError: true` and one plain English message.

## Requirements

### Requirement 1: check_package

**User Story:** As an agent, I want one verdict for one package, so that I stop before installing a ghost.

#### Acceptance Criteria

1. WHEN `check_package` receives `{ ecosystem, name, version?, intent? }` with a valid ecosystem and a name that normalizes to a non-empty string, THE MCP_Server SHALL return the Verdict produced by the Check_Function as JSON text.
2. THE MCP_Server SHALL build the `PackageRef` with `source: "mcp"`, with `normalizedName` produced by `normalize` from `@phantom/core`, and with `intent` when it is given.
3. WHEN `name` holds an inline version (`left-pad@1.0.0`, `requests==2.0`) and `version` is absent, THE MCP_Server SHALL use `splitNameAndVersion` from `@phantom/core` to separate them.
4. IF the ecosystem is not `npm` or `pypi`, or the name is empty or normalizes to an empty string, THEN THE MCP_Server SHALL return a Tool_Error and SHALL NOT call the Check_Function.

### Requirement 2: check_manifest

**User Story:** As an agent, I want to check every dependency of a manifest in one call.

#### Acceptance Criteria

1. WHEN `check_manifest` receives `{ path }` or `{ content, kind }`, THE MCP_Server SHALL return a JSON array with one Verdict per dependency.
2. WHEN the kind is `package.json`, THE MCP_Server SHALL read the keys of `dependencies` and `devDependencies`, with the value as the version.
3. WHEN the kind is `requirements.txt`, THE MCP_Server SHALL read one package per line, and SHALL ignore empty lines, comments (full-line and inline), option lines (starting with `-`), URLs and local paths.
4. WHEN the kind is `pyproject.toml`, THE MCP_Server SHALL read the strings of `[project].dependencies` only.
5. WHEN `path` is given without `kind`, THE MCP_Server SHALL infer the kind from the file name (`package.json`, `requirements*.txt`, `pyproject.toml`).
6. IF a `package.json` dependency points to a non-registry source (`file:`, `link:`, `workspace:`, `portal:`, git or tarball URLs, `user/repo` shorthand), THEN THE MCP_Server SHALL skip it and list it in a second text block.
7. IF the input is invalid, the file cannot be read, the content is not valid for its kind, the content exceeds 1 MiB, or the manifest holds more than 100 dependencies, THEN THE MCP_Server SHALL return a Tool_Error and SHALL NOT call the Check_Function.
8. THE MCP_Server SHALL NOT use a `path` to do anything except read that file as text.

### Requirement 3: explain_verdict

**User Story:** As a user, I want a readable autopsy of a verdict.

#### Acceptance Criteria

1. WHEN `explain_verdict` receives `{ ecosystem, name }`, THE MCP_Server SHALL run the Check_Function and return a Markdown text.
2. THE Markdown SHALL contain the action and diagnosis, the headline, the reasons, the evidence of every signal with its source, the "Did you mean" suggestion when present, and the seams.
3. WHEN there is no suggestion, THE Markdown SHALL NOT contain a "Did you mean" line.
4. THE formatter SHALL be a pure function and SHALL render untrusted text (package names, evidence values) as inline code or plain text with backticks neutralized, never as active Markdown.

### Requirement 4: Safety and failure

**User Story:** As a maintainer, I want the server to fail safe.

#### Acceptance Criteria

1. THE MCP_Server SHALL NOT throw to the client. IF a handler fails, including when the Check_Function rejects, THEN THE MCP_Server SHALL return a Tool_Error.
2. A Tool_Error SHALL never contain a Verdict with action `ALLOW`.
3. THE MCP_Server SHALL NOT install, import or execute any analysed package.
4. WHILE Demo_Mode is active, THE MCP_Server SHALL set `ctx.offline = true` and `ctx.fixturesDir` to `demo/fixtures` at the repository root, resolved from the source file location and not from the working directory.
5. WHILE Demo_Mode is not active, THE MCP_Server SHALL set `ctx.offline = false`.
6. THE MCP_Server SHALL write nothing to stdout except MCP protocol messages. Logs go to stderr.

### Requirement 5: Kiro registration

1. THE repository SHALL declare the server in `.kiro/settings/mcp.json` under `mcpServers["phantom-imports"]`, with command `node`, args `--import tsx packages/mcp/src/server.ts` and `PHANTOM_DEMO` set to `"0"`.
