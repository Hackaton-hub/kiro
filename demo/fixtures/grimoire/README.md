# Grimoire and Ledger fixtures

Fake names only. Hashes are `sha256("npm:<name>")` computed with `hashGhost`.

| Name | Hash prefix | Registry fixture |
|---|---|---|
| `demo-ghost-lib` | `f57aecc…` | `registry/npm__demo-ghost-lib.json` (404) |
| `demo-squatted-lib` | `7ee5edd…` | `registry/npm__demo-squatted-lib.json` (200, created 2026-11-28, after `firstAbsentAt` 2026-11-26) |

## Layout

Each file in `grimoire/` and `ledger/` is a complete `GrimoireFile`, one per scenario.
The providers (tasks 9.2, 9.3) must therefore accept the Grimoire path as an option
(for example `createGrimoireProvider({ path })`), defaulting to `grimoire/grimoire.json`.
Tests pass the scenario file as the path and set `ctx.fixturesDir` to `demo/fixtures`
so `checkExistence` reads `demo/fixtures/registry/<ecosystem>__<name>.json`.

| File | Scenario |
|---|---|
| `grimoire/known-ghost.json` | `demo-ghost-lib` is listed: `grimoire.known_ghost` |
| `grimoire/missing-grimoire.json` | Valid file, no entries: no match. A truly missing Grimoire is tested with a nonexistent path |
| `grimoire/corrupted.json` | Truncated JSON: provider returns `[]` |
| `ledger/absent-then-published.json` | `demo-squatted-lib` listed and now exists: `ledger.absent_then_published` |
| `ledger/still-absent.json` | `demo-ghost-lib` listed and still 404: no signal |

The older `registry/ghost.json`, `healthy.json` and `possessed.json` are unchanged
(`demo/verdicts/npm__demo-ghost-lib.json` cites `registry/ghost.json` as a source).
