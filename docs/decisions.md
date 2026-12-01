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
| 2026-12-01 | Cédric | OSV latest-version bugfix (spec + 8 properties) | 44.11 | 233.2 |