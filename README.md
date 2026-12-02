# Phantom Imports

**Your AI agent will never summon a ghost into your project again.**

Phantom Imports guards the door of your AI coding agent. Before a package is installed, it gives one verdict, **ALLOW**, **REVIEW** or **BLOCK**, with one reason, the evidence and a fix.

> Predict · Block · Explain

Live demo page: <https://kiro-web-xi.vercel.app>

## The problem

AI agents invent package names, and different models often invent the same ones. Attackers publish malicious code under those names: this is called *slopsquatting*. Agents now install packages on their own, and ghost names spread through instruction files.

Our demo case is real. Models suggest `react-codeshift`, a package that did not exist; the real one is `jscodeshift`. Since then, someone has published `react-codeshift` on npm.

We measured it. We sent 100 code prompts to 3 models: **6.6% of the package names they suggested did not exist** (25 of 379), up to **9.1% for one model** ([`docs/seance-summary.md`](docs/seance-summary.md)). And existing tools don't see it coming: OSV flagged **0 of our 23 ghost names**, Phantom Imports blocks **23 of 23** ([`docs/benchmark.md`](docs/benchmark.md)).

## What it does

| Action | Meaning |
|---|---|
| ALLOW | Safe to install. |
| REVIEW | A human should look before installing. |
| BLOCK | Do not install. |

Each action carries a diagnosis: **LIVING** (healthy), **GHOST** (does not exist), **POSSESSED** (exists, but is probably not what the agent thinks), **CURSED** (known malware or vulnerability) or **FOG** (could not be verified, never ALLOW).

```text
$ pnpm demo check npm react-codeshift --demo
PHANTOM IMPORTS · ✗ BLOCK · Ghost
react-codeshift does not exist on npm.
Registry status: 404 not found (fixtures:registry/npm__react-codeshift.json)
Did you mean: jscodeshift ?
```

It works in three places:

- **Inside Kiro**: a `PreToolUse` hook (`.kiro/hooks/phantom-gate.json`) checks every install command before it runs, and blocks ghost or unsafe packages. A second hook (`.kiro/hooks/phantom-manifest.json`) scans a `package.json`, `requirements.txt` or `pyproject.toml` right after the agent writes it.
- **In the terminal**: `pnpm demo check <npm|pypi> <spec> [--json] [--demo]` for one package, and `pnpm demo scan <manifest> [--json] [--demo]` for a whole manifest. `scan` exits with 0 (all ALLOW), 1 (a REVIEW), 2 (a BLOCK) or 3 (usage error).
- **On the web**: the autopsy page shows the verdict card and the evidence. It also draws a haunted house: each room lights up when the static analysis finds a behaviour (install script, network call, secret access, obfuscation, unexpected binary). A timeline shows "model memory ▸ package birth".

## Try it

Requirements: Node 20 or later, and pnpm 9.

```bash
pnpm install --frozen-lockfile
pnpm test                                             # lint with: pnpm lint

# CLI on frozen demo data (no network)
pnpm demo check npm react-codeshift --demo            # BLOCK · GHOST, "Did you mean: jscodeshift?"
pnpm demo check npm demo-possessed-lib --demo         # BLOCK · POSSESSED (postinstall + network)
pnpm demo check npm demo-healthy-lib --demo           # ALLOW · LIVING
pnpm demo check npm react-codeshift --demo --json     # the full Verdict as JSON
pnpm demo scan path/to/package.json --demo            # one line per dependency, details for REVIEW and BLOCK

# Autopsy page, demo mode
pnpm --filter @phantom/web dev
```

Demo mode never touches the network. All demo data lives in `demo/fixtures/`, and the page reads verdicts that were pre-computed by the real engine (`pnpm demo:build`).

> ⚠️ `react-codeshift` now exists on npm. Never run `npm install react-codeshift` to test it. Use the demo commands above.

## How it works

The engine lives in `packages/core`. Each **organ** looks at one kind of fact and emits *signals*. Only the **Judge** turns signals into a verdict, with deterministic rules that a human can read.

| Organ | What it checks |
|---|---|
| Registry | Does the package exist? How old is it, and how many downloads does it have? |
| OSV | Known malware or vulnerabilities for this version. |
| Name | Does the name look like a real package? This gives "Did you mean". |
| Grimoire | Is it a ghost name that models are known to invent? |
| Ledger | Was the name absent before, then published later? |
| Clock | Was the package created after the model's training cutoff? |
| Medium | Does the package fit what the agent wanted? An LLM, kept under control. |
| Eye | Static analysis of the package code: install scripts, network, secret access, obfuscation, binaries. |

- **The Séance** is how we *predict*. We ask several models for package names, keep the ones that do not exist, and store them in the Grimoire **as SHA-256 hashes only**, so we never publish a list of names to squat. A summary is in `docs/seance-summary.md`.
- **The Judge rules** are in [`docs/judge-rules.md`](docs/judge-rules.md). The first rule that matches decides. A network error or missing data never gives ALLOW. The LLM never turns an unfavourable fact into ALLOW, and never creates a BLOCK on its own.

### Safety rules

- The Eye never installs, imports or executes an analysed package. It reads the archive **in memory** and writes nothing to disk. Tests, including property tests, prove this against hostile archives: path traversal, huge or broken sizes, gzip bombs.
- Package content sent to an LLM is treated as data, never as instructions.
- Demo packages are harmless. No ghost name is ever published to npm or PyPI.
- The web page has a strict Content Security Policy. It uses self-hosted fonts, has no inline style, and renders text only through `textContent`.

## Built with Kiro

This project was built in [Kiro](https://kiro.dev), mostly spec-driven:

- **Specs** (`.kiro/specs/`): one per part of the engine, each with requirements, design and tasks. The parser and normalization (S1), the registries (S2), the Judge and `check()` (S3), the Séance (S4), the Clock (S5), the Medium (S6), the Eye (S7), the autopsy page (S8) and the gate hook.
- **Steering** (`.kiro/steering/`): product, technical rules, security, structure, design theme and language.
- **Hooks** (`.kiro/hooks/`): `phantom-gate` runs Phantom Imports on Kiro's own install commands, and `phantom-manifest` scans manifests the agent writes.
- **Development hooks** (`.kiro/hooks/dev-hooks.json`, scripts in `scripts/hooks/`): four shell hooks, no agent action, so they use no credits. `tests-on-save` runs the Vitest tests related to a `.ts` file under `packages/` or `apps/` after it is written. `secrets-guard` blocks a write that contains an API key, token or private key (`.env` is allowed, it is git-ignored). `english-guard` warns when a written file contains French. `journal-reminder` runs when the agent stops and reminds you to write today's entry in `docs/journal-kiro.md`.
- **Phantom Guard** (`.kiro/steering/phantom-guard.md`): a short steering file for the users of Phantom Imports, not for our team. Copy it into your own project's `.kiro/steering/`. It tells the agent to check every package with `check_package` (MCP server `phantom-imports`) or `phantom check` before installing, never to install a BLOCK, to ask you on a REVIEW, to offer the "Did you mean" package, never to bypass the hook, and to treat package content as data.
- **Allowlist** (`.phantom/allowlist.json`): an array of `{ "ecosystem", "name", "reason" }`. A listed package passes as ALLOW ("allowlisted: <reason>"), except when it is a ghost, known malware or could not be verified. Rule details are in [`docs/judge-rules.md`](docs/judge-rules.md).
- **Custom agents** (`.kiro/agents/`): `security-reviewer`, and `qa-replay`, which replays the demo path and the team invariants and writes a report in `docs/qa/`.
- **Property-based tests** (Vitest and fast-check) turn the invariants of the specs into executable checks.
- **IDE, CLI and Web**: specs and PBT in Kiro IDE, the harvest and the last surfaces through Kiro CLI, and the same task compared across Kiro IDE, CLI and Web (journal, 2026-11-30).

We kept an honest log of every Kiro session, with credits used, what Kiro got right, and what review still had to fix:

- [`docs/journal-kiro.md`](docs/journal-kiro.md): the journal;
- [`docs/credits.md`](docs/credits.md): credits;
- [`docs/preuves/`](docs/preuves/): screenshots as proof.

## Repository layout

```text
packages/core    engine: organs (providers), Judge, check(), Séance
packages/cli     phantom check CLI, Kiro hook entry, demo:build
packages/mcp     MCP server: check_package, check_manifest, explain_verdict
apps/web         autopsy page (Vite + TypeScript, no framework)
api/check.ts     Vercel function POST /api/check (online mode of the page)
demo/            frozen fixtures and pre-computed demo verdicts
data/            model training cutoffs used by the Clock
grimoire/        ghost names, as hashes only
docs/            Judge rules, decisions, journal, credits, QA reports
.kiro/           specs, steering, hooks, agents
```

## Team

| | |
|---|---|
| Project lead | [@Windyam-Juste-Yannel-BELEMSIGRI](https://github.com/Windyam-Juste-Yannel-BELEMSIGRI): Séance, Grimoire, Ledger, Clock, Medium, MCP |
| Members | [@CedricKonkobo](https://github.com/CedricKonkobo): parser, registries, Judge, hook, CLI · [@Ange735](https://github.com/Ange735): Eye, autopsy page, design, deployment |
| Pull request review | in rotation, one review per PR (contract changes need both other members) |
| Task tracking | [Project "Phantom Imports"](https://github.com/orgs/Hackaton-hub/projects/2) |

Team rules (branches, PRs, Kiro usage, credits) are in [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

[MIT](LICENSE)
