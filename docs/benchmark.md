# Competitor benchmark

Date: 2026-11-30. Input: the 23 unique ghost names from our Séance (22 PyPI, 1 npm), i.e. names that 3 models suggested and that did not exist on the registry at harvest time. Names stay in `.local/`, only counts are published here.

## What we compared

| Tool | What it checks | Ghosts flagged | Notes |
|---|---|---|---|
| OSV.dev (`/v1/querybatch`) | Known vulnerabilities and `MAL-` malware entries | 0 / 23 | A name that does not exist has no advisory, so it comes back clean. This is the same data `npm audit`-style and OSV-based scanners rely on. |
| deps.dev API | Package metadata (Open Source Insights) | 0 / 23 warned | All 23 return 404. You learn the name does not exist only if you look; nothing warns you before an install. |
| Phantom Imports | Registry + OSV + Grimoire + Ledger + Clock + Medium | 23 / 23 | `registry.not_found` gives BLOCK · GHOST for all 23 today. The 2 recurring ghosts are also in the Grimoire, so if an attacker registers them later, `ledger.absent_then_published` still flags them. |

## Takeaway

Vulnerability databases only know about packages that exist and were reported. A hallucinated name is invisible to them until someone publishes malware under it and it gets reported. Phantom Imports blocks it before the install, and keeps watching it after it gets registered.

## How it was run

A small script read the harvest cache in `.local/seance/`, kept the names with `exists: false`, sent one OSV batch query and one deps.dev lookup per name, and printed counts only. For Phantom Imports, a second script ran `registryProvider` then `judge` on the same 23 names, live against npm and PyPI: 23 × BLOCK · GHOST.
