<p align="center">
  <img src="docs/thumbnail.png" alt="Phantom Imports: stops AI agents from installing packages that should not exist" width="100%">
</p>

# Phantom Imports

**A guard for AI coding agents.** Phantom Imports stops an agent before it installs a ghost or booby-trapped npm or PyPI package, explains why, and suggests the real one.

Built with [Kiro](https://kiro.dev) for the **Kiroween 2026** hackathon, category **Frankenstein**.

![Kiroween 2026](https://img.shields.io/badge/Kiroween%202026-Frankenstein-F39A3C?style=flat-square)
![Tests](https://img.shields.io/badge/tests-1300%2B%20passing-7FE3B4?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-120E1A?style=flat-square)

| | |
|---|---|
| **Demo video** (under 3 minutes) | https://youtu.be/ZnSy3zF4Lvk |
| **Live autopsy page** (no account) | https://kiro-web-xi.vercel.app |
| **Kiro journal** (every session, with credits) | [`docs/journal-kiro.md`](docs/journal-kiro.md) |

## TL;DR

- **Problem:** AI models invent package names. Attackers register those names and wait for an agent to install them. This is called slopsquatting, and agents now run `npm install` on their own.
- **Solution:** before any install, Phantom Imports gives one verdict, **ALLOW**, **REVIEW** or **BLOCK**, with a diagnosis, the evidence and a fix such as *"Did you mean: jscodeshift?"*. It runs inside Kiro (hook and MCP), in the terminal, and on the web.
- **Proof:** across 379 package names suggested by three models, **6.6% did not exist**. On our 23 unique ghost names, OSV.dev flagged 0, the deps.dev API flagged 0, **Phantom Imports blocked 23**.

> **Guiding principle: facts decide, never the LLM.** A deterministic Judge turns signals into a verdict with rules a human can read. A network failure never gives ALLOW, and the LLM can never turn a bad fact into ALLOW.

## The problem, with a real case

AI agents kept suggesting `react-codeshift`, a name that mixes up React with the real tool, `jscodeshift`. In January 2026, someone registered `react-codeshift` on npm. Today, our live gate still stops it:

```
PHANTOM IMPORTS · ⚠ REVIEW · Possessed
The name react-codeshift looks like the real package jscodeshift.
Did you mean: jscodeshift ?
Ask the user before installing. To allow: add it to .phantom/allowlist.json.
```

## Verdicts

| Action | Diagnosis | Meaning |
|---|---|---|
| ALLOW | **LIVING** | Healthy package |
| BLOCK | **GHOST** | The package does not exist |
| REVIEW or BLOCK | **POSSESSED** | It exists, but is probably not what the agent thinks: lookalike name, install script, network call, secret access |
| REVIEW or BLOCK | **CURSED** | Known malware or vulnerability |
| REVIEW | **FOG** | Could not be verified, so never ALLOW |

Every REVIEW and BLOCK comes with at least one reason and its evidence (file and line, registry status, advisory id).

## Architecture

```mermaid
flowchart LR
    A[Install command<br/>or manifest] --> P[Parser<br/>npm pnpm yarn bun<br/>pip uv poetry]
    P --> O
    subgraph O[Organs: signal providers]
        R[Registry]
        V[OSV]
        N[Name]
        G[Grimoire]
        L[Ledger]
        C[Clock]
        M[Medium LLM]
        E[Eye static analysis]
    end
    O --> J[Judge<br/>deterministic rules]
    J --> X[Verdict]
    X --> H[Kiro hook]
    X --> MCP[MCP server]
    X --> CLI[CLI]
    X --> W[Autopsy page]
```

- **Organs** each look at one kind of fact and return signals with evidence. They never decide.
  - **Registry**: existence, versions, age and downloads on npm and PyPI.
  - **OSV**: known malware and vulnerabilities.
  - **Name**: lookalike names and *"Did you mean"*.
  - **Grimoire**: known ghost names from our harvest, stored as **SHA-256 hashes only**, so we never publish a list of names to squat.
  - **Ledger**: when a ghost name was seen missing.
  - **Clock**: a package born after the model's training cutoff.
  - **Medium**: an LLM that compares what the agent wanted with what the package does. Package content is passed as data, never as instructions.
  - **Eye**: static analysis of the package archive, read **in memory and never executed**: install scripts, network access, secret access, obfuscation, unexpected binaries.
- **Judge**: ordered rules, versioned policy, the only component that produces a verdict.
- **Contract**: one shared file, [`packages/core/src/types.ts`](packages/core/src/types.ts), that let three people build eight organs in parallel.

## Where it runs

| Surface | What it does |
|---|---|
| **Kiro hook `phantom-gate`** | `PreToolUse`: reads the agent's shell command, checks every package it would install, and stops the command before it runs. Same hook in Kiro IDE and Kiro CLI. |
| **Kiro hook `phantom-manifest`** | Scans `package.json`, `requirements.txt` or `pyproject.toml` right after the agent writes it. |
| **MCP server** | `check_package`, `check_manifest`, `explain_verdict`: the agent can ask before it installs. Registered in [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json). |
| **CLI** | `check <ecosystem> <name>` and `scan <manifest>`, with exit codes for scripts and CI. |
| **Autopsy page** | Verdict card, evidence, a haunted house whose rooms light up where the package code misbehaves, and a timeline from the model's memory to the package's birth. Served under a strict Content-Security-Policy. |

## Measured, not claimed

**The Séance** sent 100 coding prompts to three models and checked every package name they suggested.

| Model | Names extracted | Ghosts | Rate |
|---|---|---|---|
| openai/gpt-oss-120b | 175 | 16 | 9.1% |
| openai/gpt-oss-20b | 156 | 8 | 5.1% |
| qwen/qwen3.8-27b | 48 | 1 | 2.1% |
| **Total** | **379** | **25** | **6.6%** |

**Benchmark** on the 23 unique ghost names (30 November 2026):

| Tool | Ghost names flagged |
|---|---|
| OSV.dev | 0 of 23 |
| deps.dev API | 0 of 23 (answers 404 with no warning) |
| **Phantom Imports** | **23 of 23, BLOCK, GHOST** |

Vulnerability databases only know packages that exist. Phantom Imports also catches the ones that do not.

## Built with Kiro

The whole project was built in Kiro, mostly spec-driven, by three people working in parallel.

| Kiro feature | How we used it |
|---|---|
| **Specs** (15) | One spec per organ and surface in [`.kiro/specs/`](.kiro/specs/), using Build a Feature, Fix a Bug and Quick Spec. Reviews caught bugs before any code. |
| **Steering** (7) | Product, structure, language, technique, security, design theme, and `phantom-guard.md` for users, in [`.kiro/steering/`](.kiro/steering/). Tested before and after. |
| **Hooks** | `phantom-gate` and `phantom-manifest`, plus four development hooks run as shell actions (tests on save, secrets guard, English guard, journal reminder). |
| **MCP** | Our own MCP server, used by the agent inside Kiro. |
| **Property-based testing** | fast-check properties on normalization, the parser, the Judge invariants, safe archive paths and the fetch-free demo page. |
| **Custom agents** | `security-reviewer` (read only) and `qa-replay`, in [`.kiro/agents/`](.kiro/agents/). |
| **IDE, CLI and Web** | All three used and compared on the same task. |

Every session is logged in [`docs/journal-kiro.md`](docs/journal-kiro.md), with credits used, what failed, and screenshots in [`docs/preuves/`](docs/preuves/).

## Security by design

- **Never runs package code.** The Eye reads archives in memory, with size limits, entry caps, safe paths and a download limited to the official registry.
- **Hostile archives are tested.** Property tests feed truncated tars, `../` paths, links and gzip bombs, and spy on every file-system write: no crash, nothing written to disk.
- **No list for attackers.** Ghost names are committed as hashes only.
- **No real malware.** Demo packages are harmless fakes that only write a marker file.
- **Fail closed.** A registry or network failure gives REVIEW, never ALLOW.

## Run it locally

Prerequisites: Node.js and pnpm.

```bash
git clone https://github.com/Hackaton-hub/kiro
cd kiro
pnpm install
pnpm test

# Check a package (live)
cd packages/cli
pnpm exec tsx src/index.ts check npm react-codeshift

# Same check on frozen demo data, no network
pnpm exec tsx src/index.ts check npm demo-ghost-lib --demo
```

To try the guard inside Kiro, open the repository in Kiro and ask the agent to install a package that does not exist: the `phantom-gate` hook stops the command and explains why.

The Séance (`pnpm seance`) needs a `GROQ_API_KEY` in your environment. See [`.env.example`](.env.example).

## Repository structure

```
kiro/
├── .kiro/            # specs, steering, hooks, custom agents, MCP settings
├── packages/
│   ├── core/         # contract, organs, Judge, parser
│   ├── cli/          # check, scan, Séance, demo build
│   └── mcp/          # MCP server
├── apps/web/         # autopsy page
├── data/             # Grimoire hashes, clock data, known confusions
├── demo/             # harmless demo packages, fixtures and verdicts
└── docs/             # Kiro journal, proofs, decisions, Judge rules, QA reports
```

## Team

| Member | Role |
|---|---|
| **Windyam Juste Yannel Belemsigri** ([LinkedIn](https://www.linkedin.com/in/windyam-juste-yannel-belemsigri)) | Project lead. The Séance, Grimoire and Ledger, the model memory Clock, the Medium, the MCP server and the development hooks. |
| **Windpouyiré Faissal Cédric Konkobo** ([LinkedIn](https://www.linkedin.com/in/windpouyir%C3%A9-faissal-c%C3%A9dric-konkobo/)) | The install-command parser, the Registry and OSV organs, the Judge, the CLI, the `phantom-gate` hook, the monorepo and CI. |
| **Ange Bado** ([LinkedIn](https://www.linkedin.com/in/ange-bado)) | The Eye (static analysis), the autopsy page and haunted house, the deployment and the custom Kiro agents. |

Three engineering students in Morocco.

## What's next

More ecosystems (crates, Go), a public feed of ghost-name hashes, and the gate as a GitHub Action for pull requests.

---

**Phantom Imports** | Kiroween 2026 | [MIT License](LICENSE)