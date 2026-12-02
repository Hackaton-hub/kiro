# Team decisions

| Date       | Decision                                         | Who    | Why                 |
|------------|--------------------------------------------------|--------|---------------------|
| 2026-11-25 | Cédric handles Ange's setup tasks (board, docs)  | Cédric | Speed up the launch |
| 2026-11-25 | Steering + contract deadline moved to 26 Nov, 12:00 | Team | Setup took longer |
| 2026-11-26 | Contract v1.0.0 adopted (PR #35)                  | Juste, Cédric | Merged 26 Nov 11:10 with Cédric's approval; Ange's approval still to confirm |
| 2026-11-28 | phantom-gate reads the command from tool_input.command on stdin (same format in IDE and CLI) | Cédric | Spike #33 |
| 2026-11-28 | phantom-gate blocks with exit code 2 + a ≤5-line message on stderr; the agent reads it and fixes its command | Cédric | Spike #33 |
| 2026-11-28 | One hook in .kiro/hooks/ protects both IDE and CLI | Cédric | Spike #33 |
| 2026-11-28 | Match only install commands (via the S1 parser), never any command containing a name | Cédric | Spike: `npm view` was wrongly blocked |
| 2026-11-29 | data/clock.json holds only gpt-oss-120b and gpt-oss-20b (2024-06, OpenAI model pages). qwen/qwen3.8-27b is omitted: the model exists (Hugging Face, Qwen/Qwen3.8-27B) but its official model card states no training cutoff, and third-party sites are not accepted as sources | Clock spec (task 1.1) | Cutoffs must come from an official provider page; never estimated |
| 2026-11-30 | A bare PyPI version (2.31) counts as exact in isExactVersion; the parser never produces it | Cédric | Harmless, correct for OSV |
| 2026-11-30 | medium.property.7 / .9 flaky in full runs on Windows (timeout, ENOTEMPTY); tracked by Juste, not blocking S3a | Cédric | Out of S3a scope |
| 2026-12-01 | For a range such as ^1.2.0, the OSV provider queries OSV with the latest published version from the registry (npm dist-tags.latest, PyPI info.version; for an npm dist-tag ref like axios@next, dist-tags[tag]), not the highest version matching the range. The registry lookup and the OSV query share one ctx.timeoutMs budget. If the registry lookup fails, the provider falls back to the unversioned OSV query. Accepted trade-offs: one extra GET, and no cache sharing with the registry provider (sharing would require changing check.ts) | OSV spec (task 13, requirement 2.5) | Resolving ranges needs semver resolution and more registry data; one extra GET keeps the provider simple |
| 2026-12-01 | Global Vitest testTimeout raised to 20 s | Cédric | Property tests with temp files time out at 5 s under load on Windows (OSV, Medium) |
| 2026-12-01 | Demo fixture npm__react-codeshift.json (404) allowed: the ghost name is public (2026 case) and only appears in demo/ | Team | Real "Did you mean jscodeshift?" case for the page and the video |
| 2026-12-01 | phantom-gate hook: REVIEW blocks (exit 2, asks human); unreadable input or failed check on an install blocks; non-shell/non-install passes; PHANTOM_DEMO=1 uses frozen demo data | Team (Cédric, Juste, Ange) | A gate that lets doubt through is not a gate; never ALLOW on error; reproducible demo video |
| 2026-12-02 | Gate integration test asserts BLOCK + react-codeshift only; the "jscodeshift" suggestion assertion is added after the S3 Judge merge | Cédric | The suggestion is produced by the full Judge (S3, not merged yet); copying judge.ts would duplicate the S3 PR |
| 2026-12-02 | Four development hooks in .kiro/hooks/dev-hooks.json (tests-on-save, secrets-guard, english-guard, journal-reminder), all shell actions backed by scripts/hooks/*.ts; no agent action | Juste | Zero Kiro credits, deterministic, and they enforce the security and language steering |
