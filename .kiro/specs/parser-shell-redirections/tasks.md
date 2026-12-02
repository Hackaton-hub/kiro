# Implementation Plan

## Rules for ALL tasks

- NO optional tasks. There are no `*` markers. Every test is mandatory.
- At the first unexpected failure (a counterexample where a pass is expected), STOP, show the raw output in the chat, and wait for the user.
- Never weaken, filter or delete a test or a generator to make it pass. Existing test files are not modified.
- Never run a package install command (`pnpm install`, `pnpm add`, `npm i`, and similar). Use only tools already installed.
- Task 1 is expected to fail on the unfixed parser. A failure there is the expected outcome, but STOP after it, show the raw failure output, and wait for the user before starting task 2.
- Only `packages/core/src/parser.ts` changes, and only in task 3. `types.ts`, `gate.ts`, other organs and `apps/web` are never touched.
- The parser stays pure: no I/O, no throw, no logging of the command. Tests never use the real network.
- New files only, in `packages/core/test/`: `parser.redirections.test.ts`, `parser.redirections.property.test.ts`, `parser.redirections.generators.ts`, `parser.legacy.ts`, and `parser.redirections.helpers.test.ts` (task 3.2 only).
- Property tests use fast-check with `NUM_RUNS = 100`, like `parser.property.test.ts`.
- Commits, if planned, are Conventional Commits in English (`spec:`, `test:`, `fix:`). Commits are made only when the user asks.
- Limits 4.x are documented only. Tests pin the current behavior of 4.x. Nothing is fixed for them.

## Tasks

- [x] 1. Write bug condition exploration test (on the UNFIXED parser, it must FAIL)
  - **Property 1: Bug Condition** - Redirections and lone `&` are read as packages
  - **CRITICAL**: This test MUST FAIL on unfixed code. Failure confirms the bug exists.
  - **DO NOT modify `packages/core/src/parser.ts` in this task.** Do not fix the test or the code when it fails.
  - Create `packages/core/test/parser.redirections.generators.ts` with the redirection arbitraries and the insertion helper (operators `>`, `>>`, `<`, `N>`, `N>>`, `N<`, `&>`, `&>>`, `*>`, `*>>`, `>|`, `N>|`, `N>&`, `>&`, `*>&`, `N<&M`; standalone, glued, quoted target, complete duplication, trailing bare operator). Reuse `parser.generators.ts` without modifying it.
  - Create `packages/core/test/parser.redirections.test.ts` with the PR #73 unit table from design.md, asserted through `parseInstallCommand(..., "hook")` and, for `&` and `>|` rows, also `splitSegments`. Only rows that fail on unfixed code go here:
    - 1.1 / 2.6: `pnpm install --frozen-lockfile 2>&1` gives no package
    - 1.2: `npm install lodash 2>&1` gives `lodash`
    - 1.3: `npm i lodash > out.log`, `npm i lodash < in.txt`, `npm i lodash &> all.log` (one segment) give `lodash`
    - 1.4: `npm i lodash >out.log 2> err.log` gives `lodash`
    - 1.5 / 1.8: `npm i lodash & echo done` and `npm i lodash&echo done` give `lodash` and the segments `npm i lodash`, `echo done`
    - 1.6: `npm i lodash *> out.log` and `*>> out.log` give `lodash`
    - 1.7 / 2.4: `npm i > out.log lodash` gives `lodash`
    - 2.1: `npm i lodash >"my log.txt"` and `npm i lodash 2>'err log.txt'` give `lodash`
    - 2.7: `npm i lodash >`, `npm i lodash 2>` give `lodash`, no throw
    - 2.8: `npm i 2>&1 lodash`, `>&2 lodash`, `*>&1 lodash`, `0<&- lodash`, `3<&0 lodash`, `3<&0 4<&1 lodash`, `*>&1 *>&2 lodash` give `lodash`
    - 1.9 / 2.2 / 2.5: `npm i >| out.log evil` gives `evil` (one segment); `npm i >|out.log evil` and `npm i 2>| out.log evil` give `evil`
    - 2.2: `npm i 2>& 1 evil`, `npm i 2>& evil`, `npm i >& out.log evil`, `npm i *>& 1 lodash`, `npm i <& 3 evil`, `npm i 0<& evil` give `evil`, none, `evil`, `lodash`, `evil`, none
    - 2.7: `npm i >|`, `npm i lodash >|`, `npm i 2>&` give none, `lodash`, none, no throw
    - 2.5 / 3.4: `splitSegments` for `a >|| b` gives `a >|`, `b`; `npm i >| f | npm i evil` and `npm i >| f && npm i evil` give `npm i >| f`, `npm i evil` and `evil`
    - 2.5 / 3.8: `echo \>& npm i evil` gives `evil` (the `>` is escaped, so the `&` is a separator; today no package, one segment)
    - 2.5 / 3.8: `npm i \\& evil` (two backslashes) gives segments `npm i \\` and `evil`, packages `\\` only (today one segment, packages `\\&` and `evil`)
    - 1.9 / 2.5: `npm i lodash>|out.log` gives the single package `lodash>|out.log` (today `lodash>`); `npm i lodash>| evil` gives packages `lodash>|` and `evil` (today only `lodash>`, `evil` hidden)
    - bypass: `2>&1 npm i x`, `> log npm i x`, `npm 2>&1 install x`, `sudo > f npm i x`, `npm i --registry > f https://r.example x` give `x` (today `npm i --registry > f https://r.example x` gives `f` and `x`)
    - `rawCommand` equals the full segment text, redirections included, for each row above
  - Create `packages/core/test/parser.redirections.property.test.ts` with the bug-condition properties, one `it` per property (each tagged "Design Property N" in its name):
    - Design Property 1 (invariance): insert 0 to 3 redirection units at random token boundaries of a `structuredSegment` (before the command, inside multi-word commands such as `python -m 2>&1 pip install`, between an option and its value, after the last word). Assert the (ecosystem, name, version) list equals the original, no ref name is an operator or target, and `rawCommand` equals the modified segment.
    - Design Property 2 (duplication never swallows): for `d` in `N>&M`, `>&M`, `*>&M`, `N<&M`, `N<&-` (N and M from `fc.nat(99)`) and a package word `w`, the result of `prefix d w` contains `w`, for both ecosystems.
    - Design Property 3 (`&` separates), main arm only: `A` and `B` joined by ` & `, `&`, ` &`, `& ` equal `[...parse(A), ...parse(B)]`, `rawCommand` included. Exclude `A` ending in `>` or `<` and `B` starting with `>`. Separators preceded by an odd number of backslashes are excluded.
    - Design Property 7 (`>|` is never a pipe), first arm only: insert `>| t`, `N>| t` or `>|t` at a token boundary of a `structuredSegment`. `splitSegments` returns the same number of segments, no boundary falls inside the unit, and the parsed list equals the original. `A` `>` preceded by an even number of backslashes (`\\>|`) is a clobber. Fourth arm (glued `>|`): for a package word `p` and a word `t`, `p>|t` and `p>| t` keep one segment, and the word and every following word are still returned (`lodash>|out` gives `lodash>|out`; `lodash>| t` gives `lodash>|` and `t`). It fails on unfixed code, so it belongs here.
  - The arms of Properties 3 and 7 that already pass on unfixed code (escaped `&`, `\>|`, `>>|`, `>&|`, `<>|`) go in task 2, not here.
  - Run each file once on UNFIXED code: `pnpm exec vitest run packages/core/test/parser.redirections.test.ts` and then `pnpm exec vitest run packages/core/test/parser.redirections.property.test.ts`.
  - **EXPECTED OUTCOME**: both runs FAIL. Show the raw output in the chat.
  - Document the counterexamples (expected: refs named `2>&1`, `>`, `out.log`, `&`, `echo`, `done`, `2>&`, `3<&0`; `evil` missing for `npm i >| out.log evil`; no refs for `2>&1 npm i x`).
  - Confirm `git diff --stat` shows no change in `packages/core/src/parser.ts`.
  - **STOP here and wait for the user before task 2.**
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

- [ ] 2. Write preservation property tests (BEFORE implementing the fix)
  - **Property 2: Preservation** - Inputs outside the bug condition keep the old result
  - **IMPORTANT**: Follow observation-first methodology. Expected values are observed by running the OLD parser, never guessed.
  - Create `packages/core/test/parser.legacy.ts`: a frozen copy of the old `splitSegments`, `tokenize` and `parseInstallCommand` pipeline (the old `parseSegment` included). It reuses the unchanged exports `skipSegmentPrefix`, `matchInstallCommand`, `classifyToken`, `splitNameAndVersion`, `buildRef` and re-implements only the changed pieces. It MUST NOT import `tokenizeRaw` or `stripRedirections` (they do not exist yet). Its content is never edited afterwards.
  - Observe on the unfixed parser (a throwaway run with already installed tooling, no install, no source change; show the observed values in the chat). Pin these observed values in the tests:
    - 3.2: `npm i ">out"`, `npm i ">"=1`
    - 3.8: `npm i \& evil` (observed `\&`, `evil`; one segment), `echo \>| npm i evil` (segments `echo \>`, `npm i evil`), `echo >>| npm i evil` (segments `echo >>`, `npm i evil`), `echo >&| npm i evil`, `echo <>| npm i evil`
    - 3.3 / 3.4: `npm i lodash ">"| npm i evil` (observed `lodash`, `>`, `evil`; the quoted `>` is not a clobber, the `|` is a separator)
    - 4.1: `npm i lodash>out.log` only (`lodash>|out.log` and `lodash>| evil` are in task 1)
  - Add to `parser.redirections.test.ts` (separate `describe` blocks, nothing that exists after task 1 is edited) unit tests that PASS on unfixed code:
    - 3.1: `pip install requests>=2.0`, and `<`, `<=`, `~=`, `!=`, `requests[socks]>=2` keep name and version
    - 3.2: quote-leading words equal the observed legacy output
    - 3.3: `npm i "a&b"` gives name `a&b`, one segment; `npm i 'x>y'`; `npm i ">|" evil` gives `>|`, `evil`; `npm i lodash ">"| npm i evil` gives `lodash`, `>`, `evil`
    - bypass / non-regression guard (passes on unfixed code, must still pass after the fix): `npm i --registry 2>&1 https://r.example x` gives `x`
    - 3.4: `a && b`, `a || b`, `a ; b`, `a | b` split as the existing table; `a >> | b` and `a >>| b` split at the `|`
    - 3.5: `pnpm add left-pad 2>/dev/null` gives `left-pad`
    - 3.8: the observed rows above, each with `evil` present
    - 4.1 and (a) fail-closed rows: glued forms equal the legacy output; `npm i lodash <<EOF evil`, `npm i <(echo x) evil`, `npm i {fd}>out evil`, `npm i lodash\nnpm i evil` all contain `evil`
    - 4.2 to 4.5: `cd app\nnpm i evil`, `(npm i evil)`, `echo $(npm i evil)`, ``echo `npm i evil` `` give no package. Pinned as documentation of the open bypass.
    - 4.6 to 4.10: `npm i \| evil`, `npm i \; evil`, `time npm i evil`, `env npm i evil`, `nohup npm i evil`, `{ npm i evil; }`, `{fd}>log npm i evil`, `echo <(npm i evil)`, `cat >(npm i evil)` pinned to the observed legacy output (documented only)
    - 4.11: no test asserts PowerShell or cmd behavior
  - Add to `parser.redirections.property.test.ts` (new `it`s) the properties that PASS on unfixed code:
    - Design Property 4 (preservation vs the legacy oracle): generator combines `structuredSegment` and `commandWithoutInstall` joined with `&&`, `||`, `;`, `|`, plus quoted `&` and quoted `>` words, `\&`, `\\\&`, `\>out`, `\>|`, `\>&`, `>>|`, `>&|`, `<>|` fragments. It filters out inputs in C with an independent `isBugCondition` written in the test file (not imported from the parser): same quote model as `splitSegments` (quote opens and closes on the same character, backslash does not escape a quote), greedy left-to-right `&&` pairing, odd-backslash `isEscaped`, the `isClobberPipe` exclusions, and its own copy of the `REDIRECTION_OPERATOR` regex for the word clause. Assert `parseInstallCommand(x)` deep-equals the legacy result.
    - Design Property 5 (totality): `fc.stringOf(fc.constantFrom(">", "<", "&", "*", "2", "1", "-", " ", "\"", "'", ";", "|", "a", "npm i "))` and non-string values return an array and never throw.
    - Design Property 3, second arm: `A + " \\& " + B` is a single segment and equals the legacy oracle.
    - Design Property 7, second and third arms: `echo \>`, `echo >>`, `echo >&`, `echo <>` joined with `|` and an install command still split at the `|` and find the install. Generator draws `\>` and `\\\>` as escaped (never a redirection).
    - Design Property 2, second arm (non-regression guard for 2.8): command = install segment words + `d` + immediately `w`, with no other duplication (`d` in `N>&M`, `>&M`, `*>&M`, `N<&M`, `N<&-`, N and M from `fc.nat(99)`, both ecosystems, `NUM_RUNS = 100`). Assert `w` is in the parsed names. It passes on the unfixed parser and must still pass after the fix. It is a separate `it` (tagged "Design Property 2") and its generator is a new arbitrary; the Task 1 `duplicationCase` is not edited.
  - Run `pnpm exec vitest run packages/core/test/parser.redirections.test.ts -t "<preservation describe name>"` and the property file one property at a time with `-t "Design Property N"`, on UNFIXED code.
  - **EXPECTED OUTCOME**: all task 2 tests PASS on unfixed code. If one fails, STOP, show the raw output, and wait for the user.
  - Confirm `git diff --stat` shows no change in `packages/core/src/parser.ts` or in any existing test file.
  - _Requirements: 2.8, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11_

- [ ] 3. Fix for shell redirections and lone `&` read as packages

  - [ ] 3.1 Implement the fix in `packages/core/src/parser.ts` ONLY
    - `splitSegments`: add `isEscaped(command, i)` (odd number of backslashes directly before `command[i]`).
    - `splitSegments`: after the `&&` branch, add a lone-`&` branch outside quotes. The `&` is literal when `isRedirectionAmpersand` is true (not escaped, and the previous character of `command` is an unescaped `<` or `>`, or the next character is `>`). An escaped `&` is literal. Otherwise call `flush()` like `;`. Read the previous character from `command`, not from `current`.
    - `splitSegments`: add the `isClobberPipe` branch before the `||` and `;`/`|` branches, outside quotes only. The `|` is literal when `command[i-1] = ">"`, that `>` is not escaped, and `command[i-2]` is not `>`, `&` or `<`. Append it to `current` and continue with `i+1`.
    - Add exported `tokenizeRaw(segment)` (the current `tokenize` body, quotes kept). Make `tokenize` equal to `tokenizeRaw(segment).map(stripOuterQuotes)`, with unchanged output.
    - Add private `REDIRECTION_OPERATOR = /^(?:\d*[<>]&|\*>&|&>>?|\*>>?|\d*>\||\d*(?:>>?|<))/`.
    - Add exported pure `stripRedirections(tokens)`: no match keeps the word; a word that is exactly an operator drops itself and the next word; a glued word or a descriptor duplication drops only itself.
    - `parseSegment`: use `stripRedirections(tokenizeRaw(segment)).map(stripOuterQuotes)`, then `matchInstallCommand(skipSegmentPrefix(tokens))`. `buildRef` still receives the original `segment`.
    - Leave `classifyToken`, `matchInstallCommand`, `skipSegmentPrefix`, `splitNameAndVersion`, `buildRef`, `parseInstallCommand` unchanged. No new import, no I/O, no logging.
    - Do NOT edit any test, any generator or `parser.legacy.ts`.
    - _Bug_Condition: isBugCondition(X) from design.md (operator word not glued to a package, lone unescaped `&` outside `&&` and redirections, clobber `|` per isClobberPipe)_
    - _Expected_Behavior: expectedBehavior(result) from design.md (Properties 1, 2, 3, 7)_
    - _Preservation: Preservation Requirements from design.md (Properties 4, 5, 6)_
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [ ] 3.2 Write unit tests for the new helpers in a new file `parser.redirections.helpers.test.ts`
    - A separate file is required because `tokenizeRaw` and `stripRedirections` do not exist before 3.1 and would break `pnpm lint` in tasks 1 and 2. Existing test files and the files of tasks 1 and 2 are not touched.
    - `tokenizeRaw` keeps quotes (`>"a b"` stays one token with its quotes).
    - `tokenize` output is unchanged on the three existing cases (compare with `parser.legacy.ts`).
    - `stripRedirections`: `[">|", "f", "evil"]` gives `["evil"]`; `[">|f", "evil"]` gives `["evil"]`; `["2>&", "1", "evil"]` gives `["evil"]`; `["3<&0", "lodash"]` gives `["lodash"]`; `["*>&", "1"]` gives `[]`; standalone swallows one word; glued drops one word; duplication drops one word; quote-leading word kept; empty list; operator as last word.
    - `splitSegments` does not split `2>&1`, `>&2`, `3<&0`, `0<&-`, `&>`, `&>>`, `&&`, `>|`, `2>|`, `\&`, `\\\&`. It splits `\\&`, `\>|`, `>>|`, `\>&`, `a & b`, `a&b`, `a &b`, `a& b`, `a \| b`, `a >> | b`.
    - These expectations come from design.md and are written so that they are not weakened to pass.
    - _Requirements: 2.2, 2.3, 2.5, 2.7, 2.8, 3.2, 3.4, 3.8_

  - [ ] 3.3 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Redirections are ignored, `&` separates, `>|` is not a pipe
    - **IMPORTANT**: Re-run the SAME tests from task 1. Do NOT modify or rewrite them.
    - Run `pnpm exec vitest run packages/core/test/parser.redirections.test.ts` and then the property file, with no weakening.
    - **EXPECTED OUTCOME**: tests PASS (the bug is fixed). At the first failure, STOP, show the raw output, and wait for the user.
    - _Requirements: 1.1 to 1.9, 2.1 to 2.8_

  - [ ] 3.4 Verify preservation tests still pass
    - **Property 2: Preservation** - Inputs outside the bug condition keep the old result
    - **IMPORTANT**: Re-run the SAME tests from task 2 against the fixed parser. Do NOT modify or rewrite them, `parser.legacy.ts` included.
    - Run the preservation `describe` blocks of `parser.redirections.test.ts`.
    - **EXPECTED OUTCOME**: tests PASS (no regression). At the first failure, STOP, show the raw output, and wait for the user.
    - _Requirements: 3.1 to 3.8, 4.1 to 4.10_

  - [ ] 3.5 Run Design Property 1 (redirections invariance) alone
    - `pnpm exec vitest run packages/core/test/parser.redirections.property.test.ts -t "Design Property 1"`
    - Unchanged test, unchanged generator, `NUM_RUNS = 100`. Stop at the first counterexample and show the raw output.
    - _Requirements: 1.9, 2.1, 2.2, 2.3, 2.4, 2.6, 2.7_

  - [ ] 3.6 Run Design Property 2 (duplication never swallows the next word) alone
    - `... -t "Design Property 2"`. Same rules as 3.5. Both arms of Design Property 2 run: the task 1 bug-condition arm and the task 2 non-regression guard.
    - _Requirements: 2.3, 2.8_

  - [ ] 3.7 Run Design Property 3 (`&` separates two commands, all arms) alone
    - `... -t "Design Property 3"`. Same rules as 3.5.
    - _Requirements: 2.5, 3.8_

  - [ ] 3.8 Run Design Property 4 (preservation against the legacy oracle) alone
    - `... -t "Design Property 4"`. Same rules as 3.5. The independent `isBugCondition` filter is not loosened.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8_

  - [ ] 3.9 Run Design Property 5 (totality) alone
    - `... -t "Design Property 5"`. Same rules as 3.5.
    - _Requirements: 2.7, 3.6_

  - [ ] 3.10 Run Design Property 6 (existing S1 properties stay true, unweakened) alone
    - `pnpm exec vitest run packages/core/test/parser.property.test.ts` (whole file, eight properties, file unchanged).
    - Confirm with `git diff --stat` that `parser.property.test.ts`, `parser.test.ts` and `parser.generators.ts` are unchanged, and that `NUM_RUNS` and the generators are untouched.
    - _Requirements: 3.5, 3.6_

  - [ ] 3.11 Run Design Property 7 (`>|` is never a pipe, all arms) alone
    - `... -t "Design Property 7"`. Same rules as 3.5.
    - _Requirements: 1.9, 2.2, 2.5, 3.4, 3.8_

  - [ ] 3.12 Confirm the change scope
    - `git status` and `git diff --stat` show only `packages/core/src/parser.ts` changed, plus the new test files listed in the rules. No change in `types.ts`, `gate.ts`, other organs, `apps/web`, or any existing test file.
    - Run the integration check from design.md: the qa-replay command `pnpm install --frozen-lockfile 2>&1` gives an empty list.
    - _Requirements: 2.6, 3.6, 3.7_

- [ ] 4. Checkpoint - Ensure all tests pass
  - Run the full `pnpm lint` (whole run).
  - Run the full `pnpm test` (whole run, NO `-t` filter, NO file filter).
  - Both must pass. If any test fails, STOP, show the raw output, and ask the user. Do not weaken, filter or delete any test or generator.
  - _Requirements: 3.5, 3.6, 3.7_
