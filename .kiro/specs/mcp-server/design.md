# Design Document

## Overview

Thin adapter over `@phantom/core`. Logic lives in small pure modules. `check()` is injected, so tests never use the network.

```
server.ts        stdio entry. Reads env, builds context, registers the three tools.
tools.ts         createHandlers({ check, ctx, readFile }) -> { checkPackage, checkManifest, explainVerdict }
buildRef.ts      buildRef(input, source) -> { ok, ref } | { ok:false, error }
parseManifest.ts parseManifest(content, kind) -> { ok, entries, skipped } | { ok:false, error }
formatAutopsy.ts formatAutopsy(verdict) -> Markdown string
config.ts        buildContext(env) and REPO_ROOT (resolved from import.meta.url)
```

## Components

- **buildRef**: validates the ecosystem, calls `splitNameAndVersion` when no explicit version is given, computes `normalizedName` with `normalize`. An empty normalized name is an error. It is a new function in `packages/mcp`, but it holds no normalization of its own.
- **parseManifest**: never throws. Returns entries `{ name, version? }`. `package.json` uses `JSON.parse`. `requirements.txt` is read line by line (continuation lines joined, markers after `;` and options after ` --` removed). `pyproject.toml` uses a small scanner that finds the `[project]` table and the `dependencies` array of strings. A full TOML parser is not needed for one array and avoids a dependency.
- **tools.ts**: each handler validates input with zod, then returns `{ content: [{ type: "text", text }], isError? }`. Everything is wrapped in try/catch. Manifest checks run with a concurrency of 4.
- **formatAutopsy**: Markdown sections: title, headline, reasons, evidence table per signal (label, value, source), suggestion, seams. Untrusted strings go through `inline()` which replaces backticks and newlines.
- **config**: `PHANTOM_DEMO === "1"` gives `{ now: 2026-11-30, offline: true, timeoutMs: 4000, fixturesDir: <root>/demo/fixtures }`, the same fixed date as the CLI demo. Otherwise `{ now: new Date(), offline: false, timeoutMs: 4000 }`.

## Error handling

| Case | Result |
|---|---|
| Bad ecosystem, empty name, bad kind, unreadable file, invalid JSON, too large, too many deps | `isError: true`, one English sentence, no `check()` call |
| `check()` rejects | `isError: true`, "Could not check <name>: the check failed. Do not install it until it is verified." |

## Testing

Vitest with a fake `check` that records its calls. fast-check properties: `parseManifest` never throws and every returned name is a substring of the input; generated `package.json` round-trips its dependency names; `buildRef` never returns an empty `normalizedName`.
