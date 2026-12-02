# Requirements Document

## Introduction

Phantom Gate is the Kiro PreToolUse gate of Phantom Imports. Before the agent runs a shell command, the gate reads the command from the hook input, extracts the packages it would install, checks each one through the single engine in `packages/core`, and either lets the command run or stops it with a short message on stderr.

The gate has two parts in `packages/cli`:

- `runGate(stdinText, deps)`, an async function in `packages/cli/src/gate.ts` that turns the raw stdin text of a hook and injected dependencies `{ check, demo }` into `{ exitCode, stderr }`. It performs no process I/O and never throws.
- `packages/cli/src/hook.ts`, a thin entry point that reads stdin, reads `PHANTOM_DEMO`, calls `runGate`, writes stderr and sets the exit code. The command to run it is `node --import tsx packages/cli/src/hook.ts`.

The hook message formatter `formatHookMessage` moves from `packages/cli/src/index.ts` to `packages/cli/src/hookMessage.ts` so that both the CLI and the gate import it from one place.

Out of scope:

- The hook file in `.kiro/hooks`.
- Any change to `packages/core/src/types.ts`, `packages/core/src/judge.ts`, `packages/core/src/check.ts` or `packages/core/src/parser.ts`. These files are off limits.
- Reading or writing `.phantom/allowlist.json`.
- Installing, importing or executing any analysed package.

## Glossary

- **Gate**: The `runGate` function together with the `hook.ts` entry point.
- **Hook_Entry**: The file `packages/cli/src/hook.ts`, which performs all process I/O for the Gate.
- **Stdin_Text**: The raw text that Kiro writes to stdin for a PreToolUse hook. When it is valid JSON, the shell command is in `tool_input.command`.
- **Gate_Deps**: The object `{ check, demo, deadlineMs }` passed to `runGate`. `check` is a function with the signature of the Check_Engine, `demo` is a boolean and `deadlineMs` is an optional number of milliseconds.
- **Default_Timeout**: The constant `DEFAULT_TIMEOUT_MS` exported by `packages/cli/src/gate.ts`, with the value 4000. It mirrors the default per-provider timeout of the CLI.
- **Gate_Deadline**: The number of milliseconds that the Gate waits for `Gate_Deps.check` to settle for one `PackageRef`. It equals `Gate_Deps.deadlineMs` when provided, and otherwise 3 times the `timeoutMs` of the built context.
- **Hook_Message_Formatter**: The function `formatHookMessage(verdict, color)` in `packages/cli/src/hookMessage.ts`.
- **Check_Engine**: The `check` function exported by `packages/core`, which returns one `Verdict` per `PackageRef`. The Gate receives it as `Gate_Deps.check`.
- **Install_Parser**: The function `parseInstallCommand(command, source)` exported by `packages/core`, which returns the `PackageRef` list of a shell command.
- **Gate_Result**: The value `{ exitCode, stderr }` produced by `runGate`, where `exitCode` is 0 or 2 and `stderr` is a string.
- **Blocking_Verdict**: A `Verdict` whose `action` is `BLOCK` or `REVIEW`.
- **Demo_Mode**: The mode enabled when `Gate_Deps.demo` is true. The Hook_Entry sets it to true when the environment variable `PHANTOM_DEMO` equals `1`.
- **Demo_Context**: A `CheckContext` with `offline` true, `now` equal to `DEMO_NOW`, `timeoutMs` equal to the Default_Timeout and `fixturesDir` set to the repository folder `demo/fixtures`.
- **DEMO_NOW**: The constant exported by `packages/cli/src/demoBuild.ts`.
- **Live_Context**: A `CheckContext` with `offline` false, `now` equal to the current time and `timeoutMs` equal to the Default_Timeout.
- **Block_Text**: The `formatHookMessage` output for one Blocking_Verdict, produced with `color` false.
- **Unchecked_Message**: A stderr text that starts with `Phantom could not check this install...`. It may name the package and never contains the raw command.
- **Install_Command**: A shell command for which the Install_Parser returns at least one `PackageRef`.

## Requirements

### Requirement 1: Check install commands before they run

**User Story:** As a developer using an AI coding agent, I want install commands to be checked before they run, so that the agent cannot install a package that does not exist or is unsafe.

#### Acceptance Criteria

1. WHEN the Gate receives a Stdin_Text that is valid JSON with a string value in `tool_input.command`, THE Gate SHALL extract that string as the command.
2. WHEN the Gate has extracted a command, THE Gate SHALL call the Install_Parser with that command and the source `"hook"`.
3. WHEN the Install_Parser returns one or more `PackageRef` items, THE Gate SHALL call `Gate_Deps.check` once for each `PackageRef`.
4. WHEN the Install_Parser returns an empty list, THE Gate SHALL return a Gate_Result with `exitCode` 0 and an empty `stderr`, and SHALL NOT call `Gate_Deps.check`.
5. THE Gate SHALL obtain every verdict from `Gate_Deps.check` and SHALL leave the decision of each verdict action to the Check_Engine.

### Requirement 2: Stop the command when any package is risky

**User Story:** As a developer, I want the gate to stop the install when any package is risky, so that one bad package in a command is enough to protect the project.

#### Acceptance Criteria

1. WHEN every verdict returned by `Gate_Deps.check` has the action `ALLOW`, THE Gate SHALL return a Gate_Result with `exitCode` 0 and an empty `stderr`.
2. WHEN at least one verdict returned by `Gate_Deps.check` has the action `BLOCK`, THE Gate SHALL return a Gate_Result with `exitCode` 2.
3. WHEN at least one verdict returned by `Gate_Deps.check` has the action `REVIEW`, THE Gate SHALL return a Gate_Result with `exitCode` 2.
4. THE Gate SHALL return a Gate_Result with an `exitCode` equal to 0 or 2 and with no other value.

### Requirement 3: Explain each risky package

**User Story:** As a developer, I want a clear message for each risky package, so that I and the agent know what is wrong and how to fix it.

#### Acceptance Criteria

1. WHEN the Gate returns `exitCode` 2 because of Blocking_Verdicts, THE Gate SHALL include in `stderr` one Block_Text for each Blocking_Verdict, so that `stderr` names every package whose verdict is `BLOCK` or `REVIEW`.
2. WHEN the Gate includes more than one Block_Text in `stderr`, THE Gate SHALL separate consecutive Block_Text items with one blank line.
3. THE Gate SHALL order the Block_Text items in the same order as the packages in the parsed command.
4. THE Gate SHALL produce each Block_Text by calling the Hook_Message_Formatter with `color` set to false.
5. THE Gate SHALL omit from `stderr` every verdict whose action is `ALLOW`.
6. THE Gate SHALL produce a `stderr` that contains no ANSI escape sequence.
7. WHEN a verdict has the action `REVIEW`, THE Gate SHALL include in `stderr` a line that asks the agent to get the approval of the human before installing the package. The existing REVIEW last line produced by the Hook_Message_Formatter (`Ask the user before installing. To allow: add it to .phantom/allowlist.json.`) satisfies this criterion, and the Gate SHALL add no further text for it.

### Requirement 4: Share one hook message formatter

**User Story:** As a team member, I want one formatter shared by the CLI and the gate, so that the hook message is identical on every surface.

#### Acceptance Criteria

1. THE Hook_Message_Formatter SHALL be exported from `packages/cli/src/hookMessage.ts`.
2. THE CLI entry `packages/cli/src/index.ts` SHALL import the Hook_Message_Formatter from `packages/cli/src/hookMessage.ts` and SHALL define no second copy.
3. WHEN the Hook_Message_Formatter is called with the same verdict and `color` value as before the move, THE Hook_Message_Formatter SHALL return the same text as before the move.
4. THE `packages/cli/src/index.ts` module SHALL keep exporting `formatHookMessage` so that existing imports continue to resolve.

### Requirement 5: Fail safe

**User Story:** As a developer, I want the gate to fail safe, so that a network error, a crash or a malformed input never lets an unchecked install through.

#### Acceptance Criteria

1. IF the Stdin_Text is not valid JSON, THEN THE Gate SHALL return a Gate_Result with `exitCode` 2 and a `stderr` that is an Unchecked_Message.
2. IF the Stdin_Text is valid JSON and `tool_input.command` is missing or is not a string, THEN THE Gate SHALL return a Gate_Result with `exitCode` 0 and an empty `stderr`, and SHALL NOT call `Gate_Deps.check`.
3. IF `Gate_Deps.check` throws or rejects for any `PackageRef`, THEN THE Gate SHALL return a Gate_Result with `exitCode` 2 and a `stderr` that includes an Unchecked_Message.
4. IF `Gate_Deps.check` throws or rejects for a `PackageRef`, THEN THE Gate SHALL allow the Unchecked_Message to name that package.
5. THE Gate SHALL NOT include the raw command in `stderr`.
6. THE Gate SHALL return a Gate_Result for every possible Stdin_Text and every behavior of `Gate_Deps.check`, and `runGate` SHALL NOT throw.
7. IF `Gate_Deps.check` has not settled for a `PackageRef` within the Gate_Deadline, THEN THE Gate SHALL treat that `PackageRef` as unchecked, SHALL include an Unchecked_Message in `stderr` and SHALL return a Gate_Result with `exitCode` 2.
8. WHEN `Gate_Deps.deadlineMs` is not provided, THE Gate SHALL use a Gate_Deadline equal to 3 times the `timeoutMs` of the built context.
9. WHEN `Gate_Deps.check` settles for a `PackageRef` before the Gate_Deadline, THE Gate SHALL clear the deadline timer of that `PackageRef` so that no timer remains pending after `runGate` returns.

### Requirement 6: Run offline in demo mode

**User Story:** As a team member preparing a demo, I want the gate to run offline on fixtures, so that the demo makes no outgoing network call and gives the same result every time.

#### Acceptance Criteria

1. WHILE `Gate_Deps.demo` is true, THE Gate SHALL build the Demo_Context and SHALL pass it to `Gate_Deps.check`.
2. WHILE `Gate_Deps.demo` is false, THE Gate SHALL build the Live_Context and SHALL pass it to `Gate_Deps.check`.
3. WHILE the context has `offline` true, THE Gate SHALL make no outgoing network call.
4. WHEN the environment variable `PHANTOM_DEMO` equals `1`, THE Hook_Entry SHALL pass `demo` set to true to `runGate`.
5. THE Gate SHALL reuse `DEMO_NOW` from `packages/cli/src/demoBuild.ts` and SHALL define no second demo date.
6. THE Gate SHALL export the constant `DEFAULT_TIMEOUT_MS` with the value 4000 from `packages/cli/src/gate.ts` and SHALL use it as the `timeoutMs` of both the Demo_Context and the Live_Context.

### Requirement 7: Keep the entry point thin

**User Story:** As a maintainer, I want the entry point to stay thin, so that the gate logic is testable without a process.

#### Acceptance Criteria

1. THE `runGate` function SHALL have the signature `runGate(stdinText: string, deps: { check, demo }) => Promise<{ exitCode, stderr }>` and SHALL NOT read stdin, write to stdout or stderr, read environment variables or set `process.exitCode`.
2. WHEN the Hook_Entry starts, THE Hook_Entry SHALL read stdin to its end and SHALL pass the text unparsed to `runGate`.
3. WHEN `runGate` returns, THE Hook_Entry SHALL write the `stderr` of the Gate_Result to process stderr and SHALL set the process exit code to the `exitCode` of the Gate_Result.
4. THE Hook_Entry SHALL contain no verification logic and SHALL pass the Check_Engine from `packages/core` to `runGate` as `Gate_Deps.check`.
5. THE Gate SHALL import `PackageRef`, `Verdict` and `CheckContext` from `@phantom/core` and SHALL define no local equivalent of a contract type.
6. WHEN a module of the Gate is imported by a test or by another module, THE Gate SHALL NOT start the CLI main function.
7. THE Hook_Entry SHALL run with the command `node --import tsx packages/cli/src/hook.ts`.

### Requirement 8: Verify properties G1 to G5

**User Story:** As a maintainer, I want properties G1 to G5 checked on random inputs, so that the gate behaves correctly on commands and verdicts that no example covers.

#### Acceptance Criteria

1. THE Gate test suite SHALL include a fast-check property G1 stating that, for any input that is not an install command or is not a shell input, `runGate` returns `exitCode` 0 and `Gate_Deps.check` is never called.
2. THE Gate test suite SHALL include a fast-check property G2 stating that, for any input whose verdicts include at least one `BLOCK` or `REVIEW`, `runGate` returns `exitCode` 2 and `stderr` names every such package.
3. THE Gate test suite SHALL include a fast-check property G3 stating that, for any input whose verdicts are all `ALLOW`, `runGate` returns `exitCode` 0 and an empty `stderr`.
4. THE Gate test suite SHALL include a fast-check property G4 stating that, for any invalid JSON input or any install command for which `Gate_Deps.check` throws, rejects or never settles within the Gate_Deadline, `runGate` returns `exitCode` 2.
5. THE Gate test suite SHALL include a fast-check property G5 stating that, for any input, the `exitCode` of `runGate` is in {0, 2} and `runGate` never throws, including when `Gate_Deps.check` never settles within the Gate_Deadline.
6. THE Gate test suite SHALL use fixtures from `demo/fixtures/` or injected stub verdicts and SHALL make no real network call.
7. WHEN the Gate test suite runs, THE Gate test suite SHALL pass together with `pnpm test` and `pnpm lint`.
