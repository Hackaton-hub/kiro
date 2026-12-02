# Kiro journal — Phantom Imports

One entry per working session. The "Surprise" line is never empty and never invented.

## Template
## YYYY-MM-DD · <Name> · [spec | hook | steering | MCP | PBT | agent | IDE/CLI/Web]
Goal       :
In Kiro    :
Result     :
Measure    :
Surprise   :
Proof      : docs/preuves/<file>.png

---

## 2026-11-25 · Cédric · [IDE · vibe]
Goal       : Create the pnpm TypeScript monorepo skeleton so the three of us can start
             working in parallel: packages/core (types, normalize, judge, one stub
             provider per organ), packages/cli, packages/mcp, apps/web, demo and
             data folders, Vitest + fast-check, root scripts lint / test / demo.
In Kiro    : One vibe prompt in the IDE chat (no spec: this is setup, not
             architecture). The prompt listed the folders, the stub providers
             returning [], the test setup, and told Kiro not to touch .kiro/.
             PR: [setup] chore: monorepo skeleton 
Result     : Worked on the first run, without errors. Kiro showed its plan and
             reasoning step by step while it created the files, like a chat
             conversation, so I could follow what it was doing before
             accepting. `pnpm install && pnpm test` passed; `.kiro/` is not
             ignored by Git.
Measure    : 0.8 credits · 1 attempt · 
Surprise   : The whole skeleton cost only 0.8 credits. I expected scaffolding
             a monorepo with 4 packages and 8 stub providers to cost much more.
             Seeing Kiro's step-by-step reasoning also made the result easy to
             check before accepting it.
Proof      : docs/preuves/2026-11-25-cedric-skeleton-vibe.png
             docs/preuves/2026-11-25-cedric-skeleton-tests.png

## 2026-11-25 · Cédric · [setup]
Goal       : Finish the team setup so Juste can send the launch message:
             CI, project board, tracking documents. I also took over Ange's
             setup tasks (board and docs) to speed up the start.
In Kiro    : CI written by hand . Board and documents
             done directly in GitHub and in the editor.
Result     : GitHub Actions CI runs install, lint and test on every PR.
             Project board ready: 4 columns, one card per spec (S1–S8) with
             its owner, a contract card, labels S1–S8, setup, contract, bug,
             bonus. CONTRIBUTING.md, journal, credits and decisions files added.
Measure    : 0 credit used 
Surprise   : none
Proof      : PR [setup] docs: contributing, journal, credits, decisions 
            docs/preuves/2026-11-25-cedric-board.png

## 2026-11-25 · Juste · [IDE]
Goal       : contract v1.0.0 — providers typed as SignalProvider, minimal judge, registry fixtures
In Kiro    : 5 chat prompts in Kiro IDE (steering check, providers, CLI/MCP stubs, judge, fixtures). `types.ts` was copied by hand from the team contract, no Kiro.
Result     : steering loaded and followed. 8 providers now follow SignalProvider, judge applies rule 1 (registry.not_found -> BLOCK/GHOST, else ALLOW/LIVING), 3 registry fixtures (healthy, ghost, possessed). 15/15 tests pass. Making collect() async broke the CLI and MCP stubs; fixed with one more prompt.
Measure    : ~25 min, 5 prompts, 1 regression caught by tests, ~1.7 credits used (0 -> ~2/4000)
Surprise   : Kiro said on its own that the fixture envelope (status, weeklyDownloads, body) was its choice and not part of the contract, and offered to adapt it.
Proof      : docs/preuves/2026-11-25-juste-steering-loaded.png, docs/preuves/2026-11-25-juste-steering-answer.png, docs/preuves/2026-11-25-juste-judge.png, docs/preuves/2026-11-25-juste-fixtures.png

## 2026-11-26 · Cédric · [steering]
Goal       : Write technique.md and securite.md so Kiro applies the same technical
             and security rules for the three of us, and prove the effect with a
             before / after test.
In Kiro    : Two steering files with `inclusion: always`. Same prompt asked three
             times in fresh supervised sessions: "Write a TypeScript function that
             checks whether an npm package exists and analyses its postinstall
             script. Show the code in the chat, do not create files."
             PR: [setup] steer: technique and securite — [link]
Result     : BEFORE (no team rules): no package execution, but 3 `throw`s, always
             online, its own French types, and a package that does not exist was
             rated "no risk" — the exact opposite of our product.
             AFTER, try 1: never throws, 404 → registry.not_found, no verdict
             ("only the Judge decides"), English, all three install hooks. Still
             local types: Kiro said it had not read types.ts.
             AFTER, try 2 (contract included with #[[file:packages/core/src/types.ts]]
             + rule on organ boundaries): imports the contract types, implements
             collect(ref, ctx), uses ctx.offline / fixturesDir / timeoutMs, puts
             script analysis in eyeProvider with eye.* signal IDs, full Evidence.
             Generated code was not kept (it was a test; the Eye belongs to Ange).
Measure    : 1.14 credits for the 3 answers (0.26 before, 0.88 for the two
             "after" tries) · 60 min · 1 rule rewrite
Surprise   : 1) The steering files did not show in the Kiro panel until we reloaded
             the window (Developer: Reload Window).
             2) A rule that only points to a file is not enough: Kiro did not open
             types.ts until we included it with #[[file:...]]. That single change
             took it from local types to our exact contract.
             3) Even the "after" code had two real bugs we will turn into tests:
             a missing fixture becomes "not_found" (a healthy package would look like
             a ghost in demo mode), and the regex `\.env\b` also matches
             `process.env`, which would wrongly block packages.
Proof      : docs/preuves/2026-11-26-cedric-steering-apres.png
             docs/preuves/2026-11-26-cedric-steering-apres2.png
             docs/preuves/2026-11-26-cedric-steering-apres-v2.png
             docs/preuves/2026-11-26-cedric-steering-avant.png
             docs/preuves/2026-11-26-cedric-steering-avant-2.png

## 2026-11-27 · Ange · [steering]
Goal       : Write design-theme.md so Kiro applies our visual identity and
             tone on every surface (hook, CLI, web page), and prove the effect
             with a before / after test.
In Kiro    : Same prompt sent twice in fresh supervised sessions (Auto model):
             "Write a standalone HTML page that shows the verdict card of a
             blocked npm package demo-possessed-lib (BLOCK, POSSESSED, a
             headline, two reasons, a suggestion). Show the code in the chat,
             do not create files."
             PR: [setup] steer: design theme
Result     : BEFORE (no design-theme): generic dark grey/red palette, system
             fonts, verdict shown by word + colour only (no icon), jargon
             badges ("Action : BLOCK", "Diagnostic : POSSESSED"). The UI text
             was in French (lang="fr") although langue.md requires English UI
             text: Kiro applied "answer in French in the chat" to the page
             content. It also invented a suggestion (demo-safe-lib) that does
             not exist on any registry.
             AFTER (design-theme.md loaded): English UI (lang="en"), full
             Halloween palette (Night background, Blood for BLOCK, Pumpkin for
             POSSESSED), Creepster requested for the 40px headline (not
             rendered yet: the font file is not self-hosted), JetBrains Mono for package
             names, Night text on colored badges with a code comment quoting
             that rule, word + icon on the verdict badge, a humorous headline
             with factual reasons, and the "Did you mean / Fix" lines of the
             hook template. No CDN font link, as the charter requires.
             Still wrong: the suggestion (demo-living-lib) is again invented,
             and the reasons (lookalike + young) would give REVIEW, not BLOCK,
             under the Judge rules. Both belong to the Judge, not to design.
Measure    : 0.99 credits in total (0.19 before, 0.80 for writing the
             charter and the after test) · 3 prompts · 2 lines added by hand
             (Night text on colored fills, self-hosted fonts)
Surprise   : While writing the charter, Kiro checked the contrast of every
             palette color against the background on its own, with a small
             Python script, and wrote the ratios into the file. We had only
             asked for "contrast >= 4.5:1". It did not check text on colored
             fills, which fails; we added that rule by hand.
Proof      : docs/preuves/2026-11-27-ange-design-avant.png
             docs/preuves/2026-11-27-ange-design-apres.png
             docs/preuves/2026-11-27-ange-design-contraste.png


## 2026-11-27 · Cédric · [spec · PBT]
Goal       : Implement normalize(ecosystem, name) from section 5 of the contract,
             with property-based tests, to unblock Juste (Grimoire hashes).
In Kiro    : Spec "s1-normalize" (Build a Feature, supervised): requirements →
             design → tasks, each reviewed before approval. Then tasks run one by
             one with Start task.
Result     : requirements.md: 5 requirements in EARS format. One error caught at
             review: criterion 5.2 said re_quests and re.quests normalize to
             "requests", which is wrong under PEP 503 ("re-quests"). Fixed with one
             message, before any code was written.
             design.md: 8 correctness properties; `name: unknown` so the non-string
             guard is really tested.
             Code accepted without changes. 21 unit tests + 10 property tests.
             pnpm test: 46/46 passed; pnpm lint: no errors.
Measure    : 15.32 credits (spec 7.36, code + tests 7.96) · 1h23 · 1 spec fix ·
             0 code fixes
Surprise   : 1) Kiro started a sub-agent on its own ("feature-requirements-first-
             workflow"), which listed the folder and wrote .config.kiro before the
             requirements.
             2) Kiro marked the test tasks as optional (*) and said the final
             checkpoint was "ready" without running any test. We ran them anyway.
             3) No property test failed: the code was written from the design's
             properties (it even re-trims "so the output does not change on a
             second pass"). Here the spec prevented the bug instead of PBT finding it.
             4) Kiro read our .local/ notes file, even though Git ignores it.
Proof      : docs/preuves/2026-11-27-cedric-steering-included.png
             docs/preuves/2026-11-27-cedric-spec-subagent.png
             docs/preuves/2026-11-27-cedric-normalize-spec.png
## 2026-11-28 · Ange · [spec · PBT]
Goal       : Build milestone 1 of the autopsy page (S8): a verdict card for the
             three demo packages, read from local files, with no network call
             in demo mode.
In Kiro    : Spec mode ("Build a Feature", requirements first), Supervised, Auto
             model. requirements.md, design.md and tasks.md generated, then each
             reviewed and fixed with one targeted prompt (normalize and fonts
             moved to milestone 2, ALLOW may have 0 reasons, vite/client types,
             happy-dom per test file). Tasks run one at a time with
             "Execute only task X.Y, no sub-agent", up to the checkpoint (task 6).
             PR: [S8] feat: autopsy page v1 (verdict card from demo fixtures)
Result     : apps/web shows the summon form, three example buttons and the
             verdict card (word + icon + color, diagnosis tag, headline in the
             verdict color, reasons, "Did you mean" suggestion). All text goes
             through textContent. 65 tests pass, including two property tests:
             Property 1 submits 200 random strings through the real form with
             fetch stubbed and checks fetch is never called (I6); Property 2
             checks that REVIEW and BLOCK always show at least one reason (I8).
             Found in code review, not by the spec or the tests: render() rebuilt
             the whole page, so the input was emptied after each search and the
             live region was recreated. Fixed with one prompt. Also by review:
             a missing "exactly 1 reason" test for healthy, the headline not in
             the verdict color, and pnpm lint skipping apps/*/test.
             Kiro started sub-agents on its own for task 2 (one per demo file);
             one of them reported a typo in vite-env.d.ts that did not exist.
Measure    : 25.21 credits for S8 (requirements 3.92, design + tasks 5.75,
             implementation 15.54; task 2 alone 3.04 with sub-agents) · about
             15 prompts · 0 lines of app code written by hand
Surprise   : While writing the task list, Kiro flagged on its own that its
             requirements contradicted our contract: requirement 1.7 asked for
             1 to 3 reasons in every demo verdict, but the Judge returns no
             reason for ALLOW (I8 only applies to REVIEW and BLOCK). We kept 1
             reason for the healthy demo file and the guard accepts 0.
Proof      : docs/preuves/2026-11-27-ange-s8-spec-requirements.png
             docs/preuves/2026-11-27-ange-s8-spec-requirements-fix.png
             docs/preuves/2026-11-27-ange-s8-spec-design.png
             docs/preuves/2026-11-27-ange-s8-spec-tasks.png
             docs/preuves/2026-11-28-ange-s8-kiro-tasks.png
             docs/preuves/2026-11-28-ange-s8-empty.png
             docs/preuves/2026-11-28-ange-s8-healthy.png
             docs/preuves/2026-11-28-ange-s8-ghost.png
             docs/preuves/2026-11-28-ange-s8-possessed.png
## 2026-11-28 · Cédric · [hook · IDE/CLI]
Goal       : Find out which JSON a PreToolUse hook receives for a shell command,
             whether it is the same in the IDE and the CLI, and whether a non-zero
             exit code blocks the command and sends our message to the agent.
In Kiro    : Hook created with the guided form ("Create a hook"), not by asking
             Kiro: trigger Pre Tool Use, tool name pattern empty (every tool),
             action Run Command, timeout 10 s. Two throwaway Node scripts in
             .local/ (git-ignored): a spy that records stdin, then a blocker with
             a hard-coded rule on "react-codeshift". Kiro CLI 3.7.1 installed
             tonight (native Windows, PowerShell).
Result     : The form itself answered part of the spike: the payload comes as JSON
             on stdin, and a Pre Tool Use command can allow, ask about or deny a
             call, or replace its arguments.
             IDE — prompt: run `npm install left-pad --dry-run`. Payload:
             { session_id, hook_event_name: "PreToolUse", cwd,
               tool_name: "execute_pwsh",
               tool_input: { command, description, cwd, run_in_background, timeout } }.
             The command is in tool_input.command; argv is empty.
             CLI — same prompt: the CLI ran the IDE hook from .kiro/hooks/ with no
             extra config. Same payload and tool name; only the environment
             differs (~30 KIRO_* variables vs 2 in the IDE).
             Block — exit 2 + a 5-line message on stderr: the command was blocked,
             the agent quoted our message (BLOCK, Ghost, slopsquatting), proposed
             jscodeshift and asked for approval before retrying (0.15 credit,
             9 s). `npm install left-pad --dry-run` still passed (exit 0).
             Decision: phantom-gate reads tool_input.command from stdin, blocks
             with exit 2 + a short stderr message; one hook file covers IDE and CLI.
Measure    : 0.57 credit · 1h42 (22:22 → 00:04) · 4 prompts (IDE spy, CLI spy,
             ghost, healthy package)
Surprise   : 1) The CLI reused the IDE hook as is: we expected to need a separate
             CLI agent config.
             2) The shell tool is called "execute_pwsh" on Windows: the name likely
             depends on the OS, so phantom-gate must not match a single tool name.
             3) The blocked command was not the install. The agent first ran
             `npm view react-codeshift name version time.created dist.tarball` to
             check the package (likely due to our security steering). Our
             hard-coded rule matched any command containing the name, so it
             blocked a harmless read. Lesson: block only install commands, which
             is the S1 parser's job.
             4) The CLI shows the credit cost of each turn (0.12 credit).

Proof      : docs/preuves/2026-11-28-cedric-spike-hook-panel.png
             docs/preuves/2026-11-28-cedric-spike-output-examples.png
             docs/preuves/2026-11-28-cedric-spike-hook-config.png
             docs/preuves/2026-11-28-cedric-spike-ide-prompt.png
             docs/preuves/2026-11-28-cedric-spike-ide-payload.png
             docs/preuves/2026-11-28-cedric-spike-block-ide.png

## 2026-11-29 · Ange · [spec · PBT]
Goal       : Build milestone 1 of the Eye (S7): three harmless fake packages,
             then static detection of install scripts and network access, with
             file:line evidence, without ever running package code.
In Kiro    : Spec mode ("Build a Feature", requirements first), Supervised, Auto
             model. requirements.md, design.md and tasks.md generated, each
             reviewed and fixed with targeted prompts (".ssh" as a path segment,
             URLs in comments ignored, decompression bomb caps, npm only online,
             Property 12 and 13 added for milestone 3). Tasks run with
             "Start task", one sub-task at a time, up to "END OF MILESTONE 1: STOP".
             PR: [S7] feat: install-script and network detection (milestone 1)
Result     : demo/fixtures/eye/ holds demo-healthy-lib, demo-possessed-lib
             (postinstall that writes a marker, fetch to a .invalid host on
             line 7) and demo-snooper-lib (reads a fake ~/.ssh key that says
             "Not a real key"). eyeProvider reads them as text only and returns:
             healthy -> nothing; possessed -> eye.install_script
             (package.json:7) + eye.network (scripts/postinstall.js:7).
             149 tests pass, including 6 fast-check properties.
             Found in review and fixed with Kiro prompts: a regex literal such as
             /'/ hid the rest of the line from the detectors (an evasion, not
             just a "missed detection"); only the first install hook was
             reported; package text (ANSI codes, bidi overrides) went straight
             into evidence that the hook prints in a terminal.
             Fixed by hand: a URL passed to any call (console.log in an install
             banner) counted as network access; 4 review tests added; properties
             3 and 6 made exact instead of "at least / at most".
Measure    : 45.74 credits for S7 milestone 1 (spec ~7.4, implementation
             ~38.4) · about 25 prompts · 1 code line and 4 tests changed by hand
Surprise   : 1) Kiro added protections nobody asked for: it refuses package
             names like ../../etc, checks symlinks twice (during the walk and
             again right before reading) and skips files that are not valid
             UTF-8.
             2) The "known limitation" Kiro wrote in the design ("regex literals
             can only cause a missed detection") was in fact a bypass: one /'/
             before a fetch hid it. It took a human review to see it; Kiro then
             fixed it with a regex state in the lexer.
Proof      : docs/preuves/2026-11-29-ange-s7-spec-requirements.png
             docs/preuves/2026-11-29-ange-s7-spec-design.png
             docs/preuves/2026-11-29-ange-s7-spec-tasks.png
             docs/preuves/2026-11-29-ange-s7-kiro-tasks.png
             docs/preuves/2026-11-29-ange-s7-checkpoint.png
             docs/preuves/2026-11-29-ange-s7-tests.png
## 2026-11-29 · Juste · [spec · IDE · CLI]
Goal       : S4 Séance/Grimoire/Ledger and S5 Memory Clock before the end of development.
In Kiro    : S4 as a full spec (requirements -> design -> tasks), then tasks 1-9 run by Kiro in the spec session. S5 as a Quick Spec in a new session, all tasks run by Kiro. Harvest run by hand in the terminal (pnpm seance --runs 1), 3 terminals in parallel, models via Groq.
Result     : Harvest script (corpus of 100 prompts, Groq client with 429 retry, extraction, existence check, hashed Grimoire, summary), grimoireProvider, ledgerProvider and clockProvider with fixtures and fast-check properties. 157/157 tests, lint clean. data/clock.json holds 2 sourced rows (gpt-oss-120b, gpt-oss-20b, cutoff 2024-06, checked on the OpenAI model pages). Qwen runs mostly failed on Groq's token limit and were stopped, to be retried later.
Measure    : ~1h40, S4 ~40 credits, S5 ~23 credits, 2 of 3 models harvested with 1 run
Surprise   : For the Clock, Kiro refused to add a cutoff for qwen/qwen3.8-27b because the official model card gives none, and logged that choice in docs/decisions.md on its own. Earlier, when tests looked broken (missing install), Kiro offered to "repair first" code that belongs to Ange.
Proof      : docs/preuves/2026-11-29-juste-s4-design.png, docs/preuves/2026-11-29-juste-s4-tasks.png, docs/preuves/2026-11-29-juste-s4-tasks-1-8.png, docs/preuves/2026-11-29-juste-s4-providers.png, docs/preuves/2026-11-29-juste-seance-cli.png, docs/preuves/2026-11-29-juste-seance-parallel-1.png, docs/preuves/2026-11-29-juste-seance-parallel-2.png, docs/preuves/2026-11-29-juste-s4-kiro-asks.png
## 2026-11-29 · Cédric · [spec · PBT · sub-agents]
Goal       : Implement the S1 install-command parser that turns a shell command
             into PackageRef[] (npm, pnpm, yarn, bun, pip, uv, poetry), using
             normalize(), so phantom-gate only blocks real install commands.
In Kiro    : Spec "s1-parser" (Build a Feature, supervised), each document
             reviewed before approval. Tasks run with Start task; Kiro delegated
             the test tasks to sub-agents (3.2 and 3.3 in parallel, 3.4–3.11 one
             after another because they edit the same file).
Result     : requirements.md: 7 requirements. Two fixes at review: GitHub
             shorthand `user/repo` added to non-registry specs (npm treats it as a
             GitHub repo); `--extra-index-url`, `-e`, `--editable` added to options
             that take a value.
             design.md: 8 correctness properties. Two fixes at review: recognise
             `py -m pip install` (the standard on Windows) and
             `python3 -m pip install`, and skip a leading `sudo` and `NAME=value`
             assignments (`sudo npm i <ghost>` would otherwise bypass the guard);
             keep each value option glued to its value in the property-5
             generator, to avoid false failures.
             Code: 83 unit tests for the parser, 8 property tests, 216 tests in
             the repo; pnpm test and pnpm lint pass. `npm view`, `npm ci`,
             `npm install` with no package, `pip list` and `pip show` return [],
             which fixes the false positive found in yesterday's spike.
Measure    : 35.54 credits (spec 9.34, code + unit tests 11.22, property tests
             14.98) · 1h18 (20:22 → 21:40) · 4 fixes at spec review · 0 code fixes
Surprise   : 1) Kiro ran the test tasks through sub-agents, in parallel when they
             touched different files. It only gets their summaries: when we asked
             whether a property had failed, it could not tell. Lesson: to keep
             PBT evidence, run property tasks one by one in the main session.
             2) A sub-agent added archive formats on its own (.tar.bz2, .tar.xz,
             .egg) beyond the spec.
             3) After task 1.1, lint failed in apps/web (`@phantom/core` not
             linked). Kiro found the cause was outside its task and asked before
             running `pnpm install`; we ran it ourselves.
             4) No property failed on the parser; one failure in task 3.3 came
             from a bug in a throwaway test, not in the parser.
Proof      : docs/preuves/2026-11-29-cedric-parser-spec.png

## 2026-11-29 · Juste · [spec · PBT]
Goal       : S6 Medium before the end of development.
In Kiro    : Quick Spec in a new session. Auto was rate limited, switched to Claude Sonnet 5.5 (1.3x) to finish.
Result     : mediumProvider (Groq client injected, strict JSON output, package content passed as delimited data, disk cache in demo/fixtures/medium/, offline = cache only). 330/330 tests, lint clean. I3 checked with fast-check against the real judge.
Measure    : ~25 min, ~41 credits (8.5 spec + 32.4 tasks)
Surprise   : Kiro found on its own that the real registry fixtures keep data under a `body` key, so the prompt would have had an empty description; it fixed it and added a regression test.
Proof      : docs/preuves/2026-11-29-juste-s6-medium.png, docs/preuves/2026-11-29-juste-s5-clock.png

## 2026-11-30 · Cédric · [spec · PBT · sub-agents]
Goal       : Implement S2: registryProvider (npm, PyPI) and osvProvider, with a
             shared HTTP client, offline fixtures and property-based tests.
In Kiro    : Spec "s2-registries" (Build a Feature, supervised), each document
             reviewed. Unit-test tasks run with Start task; property-test tasks
             delegated to the sub-agent with explicit rules: write the properties
             one by one, run the file after each, stop on the first failure
             without fixing, and return the raw output.
Result     : Before writing the spec, we read the existing fixtures: format
             { status, weeklyDownloads, body }, naming <ecosystem>__<name>.json,
             no PyPI or OSV fixture yet. Thresholds set from them: young < 30
             days, low downloads < 100/week.
             Six fixes at spec review, all before any code:
             - requirements: PyPI `==X` / `===X` counts as an exact version (our
               parser keeps the operator); offline evidence source is relative
               (`fixtures:registry/<file>`), never an absolute path such as
               C:\Users\…; registry fixtures added for the malware and
               vulnerable demos, otherwise they would show FOG instead of CURSED.
             - design: factories createRegistryProvider / createOsvProvider so
               tests can inject a fake fetch without changing the contract;
               scoped npm names encoded as %2F; OSV only receives a bare exact
               version, never a range.
             Result: http.ts (timeout, User-Agent, per-session cache), registry.ts,
             osv.ts, 7 new fixtures, 9 + 8 property tests, unit and smoke tests.
             442 tests pass; pnpm lint passes. The only failure is the known
             Eye symlink test (EPERM on Windows), owned by Ange.
Measure    : 53.82 credits (spec 8.09, tasks + fixtures + HTTP + registry
             24.32, OSV + wiring + smoke tests 21.41) · 2h14 (00:56 → 03:10) ·
             6 spec fixes · 1 test fix · 0 provider fixes
Surprise   : 1) In a spec session, the main agent is a coordinator with no
             file-writing tools: it delegates all code and tests to the
             "spec-task-execution" sub-agent. This explained why it could not
             tell us yesterday whether a property had failed.
             2) PBT found a counterexample on property 8, shrunk 6 times to
             `@a/a`, status 200, `{"versions":{}}`. The bug was in the test (it
             required at least one signal), not in the provider. It also showed
             a real gap: an npm package with no versions (unpublished) gets no
             signal. Noted as a possible improvement.
             3) The "raw output" goes through the coordinator, which retypes it:
             it corrected one mistyped stack line on its own. For truly raw
             proof, run the command yourself.
             4) An open editor tab with auto-save kept conflicting with the
             sub-agent ("content of the file is newer"); closing the tab and
             turning off auto-save fixed it.
             5) The PBT status tool exists only for the sub-agent. Two parallel
             calls collided while writing tasks.meta.json; one retry alone worked.
             Kiro refused to claim it had recorded a status it could not record.
Proof      : docs/preuves/2026-11-30-cedric-s2-spec.png
             docs/preuves/2026-11-30-cedric-s2-pbt-counterexample.png
## 2026-11-30 · Juste · [IDE/CLI/Web]
Goal       : Compare the three Kiro surfaces on the same small task.
In Kiro    : Same prompt in Kiro IDE (chat, Auto), Kiro CLI 3.7.1 (`kiro-cli chat`, auto) and Kiro Web (app.kiro.dev, default mode, Auto, repo Hackaton-hub/kiro): read docs/seance-summary.md and produit.md, write 3 English sentences for the video opening, change no file.
Result     : All three read both files, changed nothing and gave usable sentences.

| Surface | Credits | Time | Headline figure | Notes |
|---|---|---|---|---|
| IDE | 0.15 | 7s | 6.6% (25/379, computed) | Avoided the word "Séance" because the design steering keeps organ names for the autopsy badges |
| CLI | 0.17 | 7s | 6.6% (25/379, computed) | Kept "Séance" but flagged that it breaks the steering rule and offered an alternative; credits shown per turn and per session |
| Web | 0.11 | 7s | 9.1% (one model, 16/175) | Picked the most striking single-model figure and gave 6.6% as an option; runs in a cloud sandbox on the GitHub repo, needs the GitHub app on the org |

Verdict    : IDE for specs and PBT (steering, diffs, supervised edits). CLI for long batch work and quick checks from the terminal. Web for tasks you want to run away from the laptop, but it reads the remote repo, so unpushed work is invisible to it.
Measure    : 3 runs, 0.43 credits in total
Surprise   : Same steering, three different choices on the same question: the IDE dropped "Séance", the CLI kept it and warned, the Web led with a different figure.
Proof      : docs/preuves/2026-11-30-juste-surface-ide.png, docs/preuves/2026-11-30-juste-surface-cli.png, docs/preuves/2026-11-30-juste-surface-web.png

## 2026-11-30 · Ange · [spec · PBT]
Goal       : Milestone 2 of the Eye (S7): detect secret access, obfuscated code
             and unexpected binaries, with Properties 7 to 11.
In Kiro    : Existing S7 spec, tasks 8 to 12 run with "Start task", one at a
             time, each reviewed against real-world code before the next one.
             PR: [S7] feat: secret access, obfuscation and binary detection
Result     : eye.secret_access (.ssh/.aws path segments, .npmrc, the whole
             environment enumerated or serialized), eye.obfuscation (eval or
             Function around a decoder, long encoded lines, long encoded strings),
             eye.unexpected_binary (binary extensions, ELF/PE/Mach-O magic read
             from the first 4 bytes only). 479 tests pass, Properties 7 to 11
             included. demo-snooper-lib is now detected for real (index.js:5).
             Changed after review, by hand, with the spec updated to match:
             - Any use of process.env as a value counted as secret access, and
               that signal is decisive: `env: { ...process.env }` for a child
               process or `const { HOME } = process.env` would have blocked
               healthy build tools. Now only JSON.stringify / Object.keys,
               values, entries / for...in over process.env count. Property 8
               now also checks that these common uses never trigger.
             - Obfuscation only matched a line made entirely of base64; real
               payloads sit in a string. Added long encoded strings and
               new Function(atob(...)); data URIs still do not match.
             - A test "evidence never contains the secret" passed vacuously
               (no signal was produced at all); it now asserts the signal first.
             - Added a test for a real non-UTF-8 .node file read from disk.
Measure    : 23.43 credits (135.72 -> 159.15) · 14 tasks · 2 detection rules,
             1 test and 4 new tests changed by hand
Surprise   : The code matched its spec and every property passed, yet against
             real packages it would have blocked thousands of healthy ones
             (`env: { ...process.env }`) and missed real obfuscation (base64
             inside a string). The spec itself was too naive; only a review with
             real-world examples showed it.
Proof      : docs/preuves/2026-11-30-ange-s7-m2-checkpoint.png
## 2026-11-30 · Ange · [agent]
Goal       : Create the two custom agents of the plan: security-reviewer (reads a
             diff and flags violations of the security steering and of I6, I7,
             I8) and qa-replay (replays the demo path and the invariants and
             writes a report), then use each one once for real.
In Kiro    : One Vibe prompt, Supervised. Kiro checked the agent format in its
             docs and wrote .kiro/agents/security-reviewer.md and qa-replay.md
             (Markdown + YAML front matter, tools and permission rules).
             security-reviewer: read only, git read commands only, no file
             write, no pnpm/npm/node, no web access. qa-replay: an allow list of
             pnpm commands, may write only docs/qa/<date>-replay.md.
             PR: [setup] feat: Kiro agents security-reviewer and qa-replay
Result     : security-reviewer on the haunted-house PR (#53): verdict FIX FIRST,
             nothing blocking, 3 checks. Two were already fine (clock source date,
             reasons match signals); the third was real: a failure in
             autopsyView silently showed nothing. Fixed in #53 (the page now says
             "Autopsy details are unavailable"). It also said it could not read
             images and asked for a human check of the screenshots: the IDE
             terminal showed the local user name, so 10 captures were masked (#54).
             qa-replay: 11 steps, no failure, 3 "not available yet" (snooper
             verdict not merged yet, no CLI check command, no /api/check).
             Fixed by hand after review: qa-replay marked "Eye (I7)" as pass
             although no test covers I7 yet; I7 is now a separate step that only
             counts tests naming I7.
Measure    : 3.79 credits (131.93 -> 135.72) · 1 prompt to create, 2 runs
             (0.97 and 0.80) · 1 agent rule changed by hand
Surprise   : The security agent found a real defect in a PR that 507 tests
             passed (a silent failure path), and it was honest about its limits:
             it said it could not read images and asked for a human look, which
             is how we found the user name in our screenshots.
Proof      : docs/preuves/2026-11-30-ange-agents.png
             docs/preuves/2026-11-30-ange-agent-security.png
             docs/preuves/2026-11-30-ange-agent-qa.png
             docs/qa/2026-11-30-replay.md
## 2026-11-30 · Ange · [spec · PBT · deploy]
Goal       : Put the demo page online, then build milestone 3 of the autopsy
             page (S8): a haunted house where the rooms light up for each
             eye.* finding, the "model memory ▸ package birth" timeline and a
             text chronology.
In Kiro    : Deploy without Kiro (Vercel config only). S8 spec extended for
             milestone 3 in Spec mode (requirements 12 and 13 added: demo
             fixtures aligned with the real Eye output, safe rendering under the
             strict CSP), tasks run with "Start task", one at a time.
             PRs: [S8] chore: Vercel deploy config (#48) and
             [S8] feat: haunted house, timeline and chronology (milestone 3)
Result     : https://kiro-web-xi.vercel.app/ serves the demo page with a strict
             Content-Security-Policy, so the browser itself blocks any outgoing
             call from the demo page (I6).
             Milestone 3: the possessed demo verdict now carries the exact Eye
             evidence (package.json:7, scripts/postinstall.js:7) and a real-shaped
             clock.born_after_cutoff signal; a new demo-snooper-lib verdict lights
             the bedroom. 447 tests pass, including Property 3 (each eye signal
             lights exactly its room) and Property 4 (the chronology contains
             every value shown), and smoke tests that forbid innerHTML, style
             attributes and infinite animations.
             The house was drawn three times. Kiro's first version met the whole
             spec but was a table of coloured boxes with a triangle on top. A
             compact side view was still too small and plain. The final version
             (a floor plan seen from above, in a moonlit garden, with light
             leaking through the doors and a one-time light-on animation that
             respects prefers-reduced-motion) was drawn by hand outside Kiro, and
             the spec was updated to match (requirements 5.4, 5.11-5.13, 13.4,
             13.5, design, tasks 8.10, 8.16, 8.23).
             Also fixed by hand: demo summaries and the snooper reason made
             factual, timelineView keeps only string dates, legend list numbering,
             side-room titles overflowing.
Measure    : 59.99 credits (71.94 -> 131.93) for the S8 milestone 3 spec, two
             redesign specs and 23 tasks · deploy 0 credits · house drawing,
             its CSS and 6 small fixes by hand
Surprise   : 1) Kiro noticed on its own that the new "script" evidence (no line
             number) would break an older test, and added a task (8.3) to relax
             it to "at least one file:line per eye signal", the real intent of
             requirement 1.5.
             2) The first drawing met every acceptance criterion and was still
             ugly: a spec says what to show, not how good it looks. It took two
             redesigns driven by human eyes.
             3) Without being asked, Kiro's Verdict generator for the property
             tests injects real XSS payloads (<img onerror>, </svg><style>,
             javascript:), so every render test also checks that markup stays
             text.
Proof      : docs/preuves/2026-11-29-ange-deploy.png
             docs/preuves/2026-11-29-ange-deploy-possessed.png
             docs/preuves/2026-11-30-ange-s8-house-v1.png
             docs/preuves/2026-11-30-ange-s8-house-v1-snooper.png
             docs/preuves/2026-11-30-ange-s8-chronology.png
             docs/preuves/2026-11-30-ange-s8-house-after.png
             docs/preuves/2026-11-30-ange-s8-house-after-legend.png
             docs/preuves/2026-11-30-ange-s8-house-snooper.png
             docs/preuves/2026-11-30-ange-s8-house-snooper-card.png
             docs/preuves/2026-11-30-ange-s8-house-lights.mp4

## 2026-11-30 · Ange · [spec · PBT]
Goal       : Milestone 3 of the Eye (S7): read a real npm package online, fully in
             memory, and prove team invariant I7 (a malformed or hostile archive
             never crashes the Eye and writes nothing to disk).
In Kiro    : Existing S7 spec, tasks 13 to 17 run with "Start task". Four safety
             rules were added to design.md and tasks.md before the first task
             (ustar prefix + name, sizes, "package/" root, registry host only).
             PR: [S7] feat: online archive reading and invariant I7
Result     : eye-archive.ts: isSafeEntryPath, a hand-written in-memory tar reader
             (regular files only, bad or huge sizes stop the read, always moves
             forward, entry and size caps), gunzip with maxOutputLength (a gzip
             bomb stops at 100 MB), download from https://registry.npmjs.org only,
             redirects re-checked hop by hop, size checked while streaming,
             timeout from ctx.timeoutMs. Demo mode never loads this module.
             588 tests pass, including Property 12 (safe entry paths) and
             Property 13, team invariant I7: 100 hostile archives (random bytes,
             truncated tar, "../" and "/etc/passwd" names, links, sizes "-1" or
             "zzz") through readArchiveFiles and collect, with node:fs and
             node:fs/promises spied: no crash, no unsafe path, zero writes.
             Found in review and fixed by hand: archives whose top folder is not
             "package/" (e.g. "node/" in @types/node) hid package.json, so install
             scripts were missed (any shared top folder is now stripped); a test
             that a redirect to another host is not followed; Property 12 also
             checks that ordinary paths are accepted; a control test proves the
             fs write spy really records writes.
Measure    : 23.15 credits (159.15 -> 182.30) · 12 tasks · 1 rule and 4 tests
             changed by hand · 0 real network calls in tests
Surprise   : 1) Without being asked, Kiro wrote a generator of booby-trapped
             archives (sizes "-1" or "zzz", headers with no data, truncated tar)
             and a spy on every write function of fs, so I7 is proven, not just
             claimed.
             2) At every step the review still found a real case that neither the
             spec nor the tests had foreseen: the "node/" root of @types/node, a
             redirect to another host, a property that a reject-everything
             function would pass, a spy nobody had checked.
Proof      : docs/preuves/2026-11-30-ange-s7-m3-checkpoint.png

## 2026-11-30 · Cédric · [spec · PBT · CLI]
Goal       : Implement check(ref, ctx) — run the 8 providers and call the Judge —
             and the `phantom check` CLI, to unblock Ange's page and demo verdicts.
In Kiro    : Before the spec, an inventory with git grep: no check() anywhere,
             every provider real except `name`, Ange's demo verdicts hand-written
             in the contract format, and judge() already building the full
             Verdict. Spec "s3a-check" (Build a Feature), each document reviewed.
             Property tasks delegated one by one with "stop on first failure".
Result     : Fixes at spec review, before any code:
             - accept `pypi requests` with no version in the CLI;
             - clear each provider's deadline timer, so the CLI exits right after
               printing;
             - Property 3 ("registry failure is never ALLOW") could not pass: the
               Judge had no rule for net.unreachable. Judge rule 5 added
               (REVIEW / FOG) and POLICY_VERSION bumped to 0.2.0;
             - `process.exitCode` instead of `process.exit`, so piped JSON is not
               cut off; `--fixtures` wins over `--demo`; demo:build reuses the
               existing runner, no new dependency.
             Fix at code review: check()'s last-resort catch returned
             judge(ref, [], ctx), i.e. ALLOW. Now it passes a net.unreachable
             signal, so any unexpected error gives REVIEW / FOG.
             Result: check() (parallel providers, per-provider deadline, registry
             fallback), `phantom check` (exit 0/1/2/3, --json, --demo, --now,
             --fixtures), demo:build (written, not run), snooper registry fixture.
             5 property tests, 600 tests pass, lint passes. Ange's demo verdicts
             untouched.
             Manual run: `phantom check npm demo-ghost-lib --demo` prints
             "BLOCK · Ghost" and exits 2; demo-healthy-lib gives ALLOW and exits 0.
Measure    : 37.37 credits (spec 10.02, tasks 27.35) · 1h35 (11:40 → 13:15) ·
             5 spec fixes · 1 code fix
Surprise   : 1) Kiro did not mark the test tasks optional this time, "because the
             team rules require tests": the steering now shapes the plan itself.
             2) Kiro flagged on its own that every demo package returns ALLOW.
             Expected: the Judge only knows rules 1 and 5 until S3. That is why
             demo:build is not run yet.
             3) `pnpm --filter … exec` reports exit code 2 (BLOCK) as a failure
             and adds its own error lines: phantom-gate must call the CLI
             directly, not through pnpm.
             4) Kiro said it found no written list of the Judge's rules in the
             repo: they only exist in the contract PDF. S3 must give them in the
             prompt.
             5) Kiro tried `react-codeshift` in demo mode and got FOG, not GHOST:
             no fixture exists for it. The video needs a team decision on adding
             one.
Proof      : docs/preuves/2026-11-30-cedric-check-spec.png
             docs/preuves/2026-11-30-cedric-check-pbt.png
             docs/preuves/2026-11-30-cedric-cli-ghost.png

## 2026-11-30 · Ange · [spec · PBT]
Goal       : Milestone 2 of the autopsy page (S8): seam badges under the card,
             the shared normalize() in the demo lookup, and self-hosted fonts
             (Inter, JetBrains Mono, Creepster) under the strict CSP.
In Kiro    : Existing S8 spec. Milestone 2 detailed in Spec mode (requirements,
             design, 16 tasks), then tasks 7.1 to 7.16 run with "Start task".
             PR: [S8] feat: seam badges, normalize lookup, self-hosted fonts
Result     : seamBadges.ts (one "stitch" badge per Seam, organ names only there),
             renderSeamBadges (textContent only, no style attribute), lookup goes
             through normalize("npm", name), so "  Demo-Ghost-Lib " finds the
             ghost verdict, fonts bundled by Vite from @fontsource (21 woff2 files
             in dist, none inlined, no other origin). Creepster only on the h1.
             bundleSafety.test.ts checks fonts, the Vite inline limit and that
             apps/web never value-imports the @phantom/core entry point.
             Fixed by hand before the first task: the spec imported normalize from
             the @phantom/core entry point. A probe build failed ("readFile" is not
             exported by "__vite-browser-external"), because that entry also loads
             the providers and the seance (node:fs, node:zlib). Every test was
             green, since Vitest runs under Node. Added a "./normalize" subpath
             export in packages/core and build.assetsInlineLimit 0 (some font
             subsets are under 4 KiB and would become data: URLs, blocked by CSP).
             Found in review and fixed by hand: tests now check the exact verdict
             found and the "@version" case; Property 1 gets a third run with demo
             names in random case and spaces, so the found path (badges, house) is
             also proven fetch-free; seams that are not an array; dynamic
             import("@phantom/core"); a mutation check proves the import test fails
             on the bad import; three requirement labels corrected.
             Side find: the full suite hit a real counterexample of S7 Property 13
             (I7). A tar entry with prefix " " and name "/etc/passwd" became
             "/etc/passwd" once the shared root folder was stripped. Nothing was
             written to disk, but an unsafe path came out. Fixed in a separate PR
             (#65) with three regression tests.
Measure    : 31.96 credits (182.30 -> 214.26) · spec + 16 tasks · 2 tasks added
             and 4 test files strengthened by hand · 0 font request to another site
Surprise   : 1) Every test was green while the page could not be built for the
             browser. Only a real "vite build" showed it. The fix now has its own
             test, so it cannot come back silently.
             2) Kiro tested its own import scanner (multi-line and type-only
             imports, comments) before trusting it.
             3) A property written for S7 earlier today caught a bug in S7 while
             we were working on S8: fast-check only hit it on 1 run out of ~25.
Proof      : docs/preuves/2026-11-30-ange-s8-m2-checkpoint.png
             docs/preuves/2026-11-30-ange-s8-m2-badges.png
             docs/preuves/2026-11-30-ange-s8-m2-normalize.png

## 2026-11-30 · Ange · [spec · PBT · deploy]
Goal       : Milestone 4 of the autopsy page (S8): a Vercel function POST /api/check
             that runs check() from @phantom/core, and an online mode of the page
             that calls it, while demo mode stays fetch-free.
In Kiro    : Existing S8 spec. Milestone 4 detailed in Spec mode, then updated a
             second time after the spike (plan B). Tasks 9.1 to 9.18 run with
             "Start task".
             PR: [S8] feat: check endpoint and online mode (milestone 4)
Result     : api/_lib/handleCheck.ts (pure: 405, 400, 500 "Check failed" with no
             detail, 200 with the Verdict unchanged; ref built with normalize,
             offline false, no fixturesDir so the Medium never calls Groq and
             nothing is written to disk), api/check.ts (thin adapter, three
             security headers), onlineClient.ts (POST /api/check, 15 s abort,
             isVerdict check) and the online path in main.ts (stale responses
             ignored, examples always demo). Online mode only when the build sets
             VITE_PHANTOM_ONLINE to exactly "1" (Vercel Preview only for now).
             Property 5: the handler never invents an ALLOW. Property 6: the page
             shows ALLOW only for status 200 and a valid ALLOW Verdict.
             Spike, as planned in task 9.1.4: the first preview crashed at startup
             (ERR_MODULE_NOT_FOUND .../node_modules/@phantom/core/src/index.ts):
             Vercel compiles api/*.ts but not the TypeScript of a workspace
             package. Plan B, done by hand and checked locally before pushing:
             scripts/build-engine.mjs bundles the engine with esbuild at install
             time into api/_lib/engine/dist/engine.mjs, 4 folders deep so the
             Grimoire path still resolves. No file in api/ value-imports
             @phantom/core. Second preview: demo-healthy-lib BLOCK GHOST (940 ms
             cold), left-pad ALLOW LIVING (306 ms), GET 405, bad JSON 400.
             Fixed by hand in review: imports moved to the top of main.ts,
             requirement labels in onlineClient.test.ts, the bundle test made
             Windows-safe (pathToFileURL instead of "file://" + path).
Measure    : 44.97 credits (214.26 -> 259.23) · 2 spec passes + 21 tasks ·
             753 tests · 2 Vercel previews · 1 spike by hand
Surprise   : 1) Every local test was green while the function could not start on
             Vercel. Only the spike on a real preview showed it, which is why the
             spec stopped at 9.1.4 before writing the rest.
             2) Kiro tested its own "late response" case: submit A, submit B,
             answer A last, and the page must still show B.
             3) The first online run showed that the Judge only knows GHOST and
             FOG: axios came back ALLOW with a decisive osv.malware signal. The
             organs work; the Judge rules are missing. Online mode stays on
             Preview until Cédric adds them (directives sent).
Proof      : docs/preuves/2026-11-30-ange-s8-m4-spike1-startup-error.png
             docs/preuves/2026-11-30-ange-s8-m4-spike.png
             docs/preuves/2026-11-30-ange-s8-m4-online-example-no-fetch.png
             docs/preuves/2026-11-30-ange-s8-m4-online-express.png
## Session — 2026-12-01 — Cédric — OSV latest-version bugfix

**Goal:** fix OSV queried without a version (issue #<issue>, PR #<PR>).

**Kiro features used**
- Spec "Fix a Bug": bugfix requirements (current / expected / unchanged),
  design with 8 correctness properties, 15 tasks.
- Reviewed and corrected each phase before approving:
  - requirements: removed self-filtering of advisory ranges (OSV filters),
    dropped an untestable cache promise, added one shared time budget,
    scoped npm names (%2F), npm dist-tags;
  - design: check-level test asserts signals, not verdicts (full Judge not
    merged yet); time property made pure (`remainingMs`), no real timers;
    range limit recorded in docs/decisions.md as a required deliverable.
- Subagent delegation, one task at a time, stop at first failure.

**What happened**
- Repro online: `phantom check npm axios` showed MAL-2026-2307 (old release
  only). Exploration test written first and committed RED (4/4 failing).
- Fix in osv.ts only; the 4 exploration tests turned green unchanged.
- Property-based testing found a stale test: old Property 11 assumed one
  fetch call; adapted to the new registry GET without weakening it.
  Lesson: run the whole test file, not `-t "Property 1"` (it also matched
  "Property 11").
- Kiro added `Object.hasOwn` on dist-tags on its own (no inherited keys).
- Task 12 skipped on purpose: 6 of 8 providers cannot take a fake fetch,
  so a check-level test could hit the real network.
- Online proof after: axios and express have no OSV advisory;
  lodash@4.17.20 (exact) still reports GHSA-29mw-wpgm-hmr9.

**Watch:** task 10.2 is the only test with a real timer (30 ms, abort-based).
If CI becomes flaky, check it first.

**Next:** after S3 merge, re-run axios / express / lodash@4.17.20 online
(expected: ALLOW / ALLOW / REVIEW · Cursed).

**Credits:** 189.09 → 233.2 (44.11).

## 2026-11-30 → 2026-12-01 · Cédric · [spec · PBT · steering]
Goal       : Implement the full Judge (policy 0.3.0) and the `name` organ, so that
             the verdicts follow the contract rules instead of returning ALLOW for
             everything except ghosts.
In Kiro    : Inventory first (git grep): every organ emits exactly the contract
             signal ids; the Medium passes its suggestion in an Evidence labelled
             "suggested alternative"; no popular-package list and no confusion
             table existed. We wrote docs/judge-rules.md as the single written
             source of the rules (Kiro had found none in the repo), then spec
             "s3-judge", reviewed document by document. Property tasks delegated
             with "stop on first failure, show the raw output".
Result     : Rules: contract rules 1–10 plus two additions to approve in the PR
             (rule 9b: a decisive signal, obfuscation, unexpected binary or missing
             version gives at least REVIEW; "a decisive signal never gives ALLOW").
             eye.network alone stays ALLOW: HTTP libraries contain network code.
             Fixes at spec review: edit distance only for names of 4+ (distance 1)
             and 8+ (distance 2) characters, to avoid ws/qs/ms false positives;
             JSON data imported statically, because Ange's API bundles the engine
             with esbuild for Vercel; no "bundle check" of Ange's build in our
             tests; "Did you mean: …?" and "Fix: replace … with …" in the CLI
             message.
             The confused name of the demo is stored only as a SHA-256 hash in
             data/known-confusions.json; `phantom check npm <ghost> --demo` now
             shows "Did you mean: jscodeshift?".
             11 property tests (8 Judge invariants, 3 for `name`), all pass at 200
             runs. The demo agreement test confirms the engine finds the same
             action and diagnosis as Ange's 4 hand-written verdicts. demo:build
             then regenerated 14 demo verdicts (4 updated, 10 new), with Ange's
             agreement. Manual check on 11 demo packages: 10 match.
Measure    : 43.72 credits (spec 10.99, tasks 32.73) · ~2h25 over three sittings ·
             4 spec fixes · 1 outdated test updated · 0 Judge fixes
Surprise   : 1) The data test we asked for caught a real leak: the ghost name was
             in plaintext in a CLI test written during S3a. The sub-agent replaced
             it with a fictional name.
             2) PBT counterexample on a test written for the old Judge: "registry
             failure gives exactly REVIEW / FOG". With the full Judge, another
             signal can make an earlier rule BLOCK first. The test was outdated,
             not the Judge; its real guarantee ("never ALLOW") still holds.
             3) Kiro marked the property tasks optional again in this spec, unlike
             S3a: the steering does not always win.
             4) The manual demo check found an integration bug in the Clock: it
             reads data/clock.json with a path relative to the working directory,
             so it is silent when the CLI runs from packages/cli, and it would be
## 2026-12-01 · Cédric · [spec | PBT]
Goal       : fix OSV queried without a version (axios flagged with an old MAL- advisory)
In Kiro    : Bugfix spec .kiro/specs/osv-latest-version-query/, reviewed and corrected at each phase; one subagent per task; branch fix/cedric-osv-latest-version
Result     : exploration test committed red, then green after the fix in osv.ts only; properties P1-P8 green; online: axios and express have no OSV advisory, lodash@4.17.20 still reports GHSA-29mw-wpgm-hmr9
Measure    : ~1h30, 1 stale test found by PBT, task 12 skipped (6/8 providers cannot take a fake fetch), 44.11 credits
Surprise   : PBT caught the old Property 11 test assuming one fetch call; Kiro added Object.hasOwn on dist-tags without being asked
Proof      : docs/preuves/2026-12-01-cedric-osv-before-axios.png, docs/preuves/2026-12-01-cedric-osv-after.png

## 2026-12-02 · Cédric · [spec | hook | PBT | IDE/CLI]
Goal       : phantom-gate PreToolUse hook that blocks ghost or unsafe installs (#64, PR #71)
In Kiro    : Quick Spec .kiro/specs/phantom-gate/ (reviewed twice); properties G1-G5; .kiro/hooks/phantom-gate.json (live enabled, demo disabled); branch feat/cedric-phantom-gate
Result     : blocked in the IDE (demo, then live with a real npm 404) and in the Kiro CLI; 70 tests green; jscodeshift suggestion waits for the S3 Judge
Measure    : ~2h over two blocks, 3 IDE attempts before a valid block, 1 missing fixture (copied from S3), 44.03 credits
Surprise   : the agent refused the install on its own (steering), so the hook never ran; react-codeshift is now registered on npm (real slopsquatting), live minimal Judge says ALLOW
Proof      : docs/preuves/2026-12-02-cedric-gate-blocks-ghost-ide.png, docs/preuves/2026-12-02-cedric-gate-blocks-ghost-cli.png

## 2026-12-02 · Ange · [fix · PBT]
Goal       : Regenerate the 4 S8 demo verdicts with the real engine (pnpm demo:build),
             as Cédric asked, and adapt the page tests to the engine output.
In Kiro    : Nothing new in Kiro. Done by hand with the existing specs; the S8
             requirements (1, 12 and the Example_Button glossary entry) were
             updated by hand to match.
             PR: [S8] fix: real demo verdicts, Clock data path and fixture sources
Result     : Two engine bugs found while regenerating, both fixed with
             regression tests that fail without the fix (mutation checked):
             1) The Clock read "data/clock.json" relative to the working
             directory. pnpm demo, pnpm demo:build and the hook run inside
             packages/cli, so the Clock was silent there: demo-clock-new and
             demo-squatted-lib were REVIEW instead of BLOCK, and the possessed
             verdict lost the evidence of its timeline. The path is now resolved
             from clock.ts, 4 levels up like the Grimoire file, so it also holds in
             the Vercel engine bundle.
             2) Once the Clock spoke again, its "first published" source was the
             absolute fixture path, which would have put a home folder in the
             committed verdicts. It now cites "fixtures:registry/<file>", like the
             Registry provider, and a test scans every committed verdict for
             absolute paths.
             Demo: with the real Name organ, demo-ghost-lib has no "Did you mean"
             any more. The ghost example button is now react-codeshift (the video
             case), and a healthy jscodeshift fixture makes its suggestion lead to
             an ALLOW verdict. 14 page tests adapted: same actions and diagnoses,
             evidence and badges as the engine writes them. Property 1 now reads
             the demo names from demo/verdicts, so every reachable name is covered.
Measure    : 0 Kiro credits (by hand) · 16 verdicts regenerated · 2 engine bugs ·
             927 tests
Surprise   : 1) A silent failure hid a second bug: the Clock never wrote its
             absolute path into the committed verdicts only because it never ran.
             2) The bug only showed with Cédric's agreement test style: compare the
             same engine run from two working directories.
Proof      : packages/cli/test/demoBuild.test.ts (demo:build from packages/cli,
             no absolute path in committed verdicts)
             packages/core/test/providers/clock.test.ts (DEFAULT_CLOCK_DATA_PATH)

## 2026-12-02 · Ange · [fix]
Goal       : Fix a contradiction on the autopsy page found during the online test:
             express is ALLOW ("No problem found: safe to install") but the house
             section said "Where it misbehaves" with a lit room.
In Kiro    : Nothing new in Kiro. Done by hand; S8 requirement 5.10 and the design
             were updated by hand.
             PR: [S8] fix: neutral house heading for ALLOW verdicts
Result     : For ALLOW, the heading is "What the code analysis noticed" with "None of
             this blocked the package."; REVIEW and BLOCK keep "Where it misbehaves".
             The rooms still light up, so no finding is hidden. The first idea,
             "What the Eye noticed", broke the team rule that organ names stay in
             the seam badges, so the wording uses plain words. One regression test,
             checked to fail without the fix.
Measure    : 0 Kiro credits (by hand) · 2 tests · 194 web tests
Surprise   : Only the real engine online produced this case: the demo fixtures had
             no ALLOW verdict with a finding.
Proof      : apps/web/test/autopsyRender.test.ts ("house heading follows the action")
## 2026-12-02 · Ange · [agent]
Goal       : Final QA replay on main after all S7 and S8 merges (#65, #66, #67, #72),
             with the qa-replay agent.
In Kiro    : Custom agent qa-replay (.kiro/agents/qa-replay.md), one prompt "replay".
             Before the run, two steps of the agent were updated by hand: step 12
             now runs the api/**/*.test.ts files instead of "not available yet",
             and step 6 also expects react-codeshift and jscodeshift.
             PR: [QA] docs: final replay of main and qa-replay agent update
Result     : 11 of 12 steps pass on commit a51826c: install, lint, 927 tests, web
             build, demo verdicts, I6, I8, the Eye, I7, CLI and /api/check (35 tests,
             route never called). Step 5 is a strict fail kept as is: the bundle
             holds two URLs that are text, not requests (the "training cutoff"
             evidence source and the SVG namespace); the CSP connect-src 'self'
             would block any request anyway.
Measure    : 2.37 credits (Kiro estimate) · 12 steps · 0 file changed outside
             docs/qa/
Surprise   : The team's own phantom-gate hook blocked the agent's first command:
             the install parser read the shell redirect "2>&1" as a package name
             (also ">" and "out.log" in "npm i lodash > out.log"). A false GHOST on
             a healthy command, found by the QA agent and reported to Cédric.
Proof      : docs/qa/2026-12-02-replay.md
             docs/preuves/2026-12-02-ange-qa-replay.png

## 2026-12-02 · Cédric · [spec · PBT · IDE]
Goal       : fix the test-day bugs in my scope: shell redirections read as packages
             (PR #73), PyPI 2.31 vs 2.31.0 (#63), wrong POSSESSED headline for
             secret access, ALLOW message contradicted by its evidence (#62), and a
             newline bypass of phantom-gate reported to Juste
In Kiro    : "Fix a Bug" spec .kiro/specs/parser-shell-redirections/ for the redirections
             (each document reviewed and corrected before approval); Vibe sessions
             with tests first for the other bugs; one branch per fix
Result     : redirections (#76) and PEP 440 (#78) merged; secret headline in #79,
             waiting for review; ALLOW evidence and newline fix pushed on
             fix/cedric-cli-allow-evidence. The handling of quotes in # comments on
             that branch was written outside Kiro. Still hidden from the gate:
             subshells, $( ), backticks, cmd /c and bash -c strings, time / env.
             The allowlist named in the REVIEW message is not read by any code
Measure    : 150.26 credits (277.23 -> 427.49) · 1149 tests passed, 1 skipped on the
             last branch
Surprise   : while correcting its own design, Kiro found that the new & and >|
             rules would have opened two new bypasses and added an escape guard;
             and when a data test rejected a ghost name written in plain text, it
             stopped and refused to build the name at runtime to get past the test
Proof      : docs/preuves/2026-12-02-cedric-parser-redirect-escape-guard.png
## 2026-12-02 · Juste · [MCP · CLI · spec · PBT]
Goal       : The Phantom Imports MCP server (contract section 6), taken over from Cédric who had no time left.
In Kiro    : One prompt in Kiro CLI 3.7.1 headless mode (`kiro-cli chat --no-interactive`, tools limited to file read/write and shell). Kiro wrote the spec in .kiro/specs/mcp-server/ (EARS requirements, design, tasks) and implemented it.
Result     : packages/mcp with check_package, check_manifest and explain_verdict on top of check(), stdio transport (official MCP SDK), demo mode (PHANTOM_DEMO=1), pure helpers with an injected check(), unit and fast-check tests. Registered for Kiro in .kiro/settings/mcp.json. 1163/1163 tests, lint clean. Kiro also ran an end-to-end stdio check with an MCP client in demo mode.
Measure    : 1 prompt, about 15 minutes, no human edit to the generated code
Surprise   : Kiro hit the "no plaintext confused name" test from S3 on its own and switched its fixtures to demo names; it also added limits we had not asked for (1 MiB, 100 dependencies) and refused non-registry specs (file:, git URLs).
Proof      : docs/journal-kiro.md (this entry), .kiro/specs/mcp-server/

## 2026-12-02 · Juste · [spec · hook · steering · CLI · PBT]
Goal       : The last surfaces from the contract, taken over from Cédric: allowlist, phantom scan, phantom-manifest hook, phantom-guard.md.
In Kiro    : One prompt in Kiro CLI headless mode. Kiro wrote .kiro/specs/s3b-surfaces/ (EARS requirements, design, tasks) and implemented it.
Result     : .phantom/allowlist.json is now read (never overrides osv.malware, registry.not_found or net.unreachable); `phantom scan <manifest>` with --json/--demo and exit codes 0/1/2/3; the manifest parser moved to core and is shared with the MCP; phantom-manifest hook (PostToolUse on write) runs the scan on a manifest the agent writes; phantom-guard.md steering for users. 1241/1241 tests, lint clean.
Measure    : 1 prompt, about 15 minutes, no human edit to the generated code
Surprise   : Kiro went stricter than the prompt: it refused to let the allowlist override net.unreachable, citing our security steering. It also found no documented "file saved" trigger for the v1 hook format and chose PostToolUse on write, explaining that a manual save in the editor won't fire it.
Proof      : .kiro/specs/s3b-surfaces/, this entry

## 2026-12-02 · Juste · [hook · CLI · PBT]
Goal       : The four development hooks from the plan (tests-on-save, secrets-guard, english-guard, journal-reminder), never built so far.
In Kiro    : One prompt in Kiro CLI headless mode.
Result     : .kiro/hooks/dev-hooks.json with four shell hooks (no agent action, no credits) and scripts in scripts/hooks/, with tests and fast-check properties for secrets-guard. 1324/1324 tests, lint clean. README updated by hand: Séance figures, benchmark, IDE/CLI/Web, team section fixed.
Measure    : 1 prompt, about 10 minutes
Surprise   : Kiro built the fake keys in its own tests at runtime (gsk + '_' + ...), because its secrets-guard would otherwise have blocked writing the test file itself.
Proof      : .kiro/hooks/dev-hooks.json, scripts/hooks/
