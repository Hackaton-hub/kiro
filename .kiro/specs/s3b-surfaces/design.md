# Design Document

## Overview

All logic stays in `packages/core` or in thin CLI modules that only call `core`. `check()` is injected everywhere, so tests never use the network.

```
packages/core/src/allowlist/allowlist.ts   parseAllowlist, readAllowlist, findAllowlistEntry, applyAllowlist
packages/core/src/check.ts                 applies the allowlist after judge()
packages/core/src/parseManifest.ts         moved from packages/mcp/src, exported by core
packages/cli/src/scan.ts                   parseScanArgs, runScan (pure apart from injected check/readFile)
packages/cli/src/index.ts                  `scan` dispatch next to `check`
packages/cli/src/manifestHook.ts           runManifestHook (stdin -> scan) and a thin main
.kiro/hooks/phantom-manifest.json          PostToolUse hook, matcher "write", command action
.kiro/steering/phantom-guard.md            steering for users
```

## Decisions

- **Allowlist location.** The module sits in `src/allowlist/`, four folders below the root, like `seance/grimoireFile.ts`. The path `../../../../.phantom/allowlist.json` then also resolves from the bundled engine `api/_lib/engine/dist/engine.mjs`.
- **Allowlist after the Judge.** `applyAllowlist(verdict, entries)` only lowers REVIEW or BLOCK to ALLOW. It keeps the signals and seams for the autopsy, removes the suggestion and sets the reasons. The headline is `Allowlisted: <reason>`, cut to 80 characters.
- **`net.unreachable` is never overridden.** The task names `osv.malware` and `registry.not_found`. The security steering says a check that could not be done is never ALLOW, so `net.unreachable` is added to the list.
- **`CheckOptions.allowlist`** replaces the file in tests, so a developer's real allowlist never changes a test result.
- **Parser move.** `parseManifest.ts` moves to core without code change, only its imports. The MCP server and its tests import it from `@phantom/core`.
- **Scan output.** Summary lines use icon, word and name, so color is never the only signal. Details reuse `formatHookMessage`. Names go through `clean()` because manifest text is untrusted.
- **Scan demo date.** `--demo` uses the fixed `DEMO_NOW` (same as the gate and the MCP server) unless `--now` is given.
- **Hook trigger.** The documented Kiro hook triggers are `agentSpawn`, `userPromptSubmit`, `preToolUse`, `postToolUse` and `stop`. None is a file-save event. `postToolUse` with matcher `write` fires when the agent writes a file, and the path arrives in `tool_input.path` (`file_path` for the `code` tool) on stdin. A wrapper script is needed because a plain `phantom scan <file>` command cannot read stdin. The wrapper calls the same `runScan`.
- **Hook exit codes.** For `postToolUse`, a non-zero exit shows stderr as a warning (the tool already ran). The wrapper passes the scan exit code through.

## Error handling

| Case | Result |
|---|---|
| Allowlist missing or invalid | empty list |
| Scan usage or file error | exit 3, one message, no `check()` call |
| `check()` rejects for a dependency | exit 2, "could not check" line, never ALLOW |
| Hook input not JSON | exit 1, plain message |

## Testing

Vitest with injected `check`. fast-check properties:

- the allowlist never turns a verdict that has a Never_Overridden_Signal into ALLOW, and never changes an ALLOW;
- `parseAllowlist` never throws;
- `scan --json` returns one verdict per dependency, and the exit code is the worst action;
- the manifest hook never throws and stays silent for files that are not manifests.
