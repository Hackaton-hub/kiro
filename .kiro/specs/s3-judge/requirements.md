# Requirements Document

## Introduction

S3 replaces the Judge placeholder with the full rule set (policy 0.3.0) and replaces the dummy `name` provider with a real one. The rules, headlines, reasons, suggestion and seam tables are defined in `docs/judge-rules.md`, which is the single source. This spec does not repeat them: it states what must hold and points to the file.

## Glossary

- **Judge**: The `judge` function in `packages/core/src/judge.ts`.
- **Rules_File**: `docs/judge-rules.md`.
- **Rule_Table**: The table "Rule order" of the Rules_File (rules 1 to 10 and 9b).
- **Unfavourable_Signal**: Any signal of the input list. Every signal id of the contract is unfavourable.
- **Suggested_Alternative**: An Evidence item whose label is `suggested alternative`.
- **Name_Provider**: `nameProvider`, and its factory `createNameProvider(data)`, in `packages/core/src/providers/name.ts`.
- **Popular_List**: The file `data/popular-npm.json` or `data/popular-pypi.json`, a JSON array of real package names.
- **Confusion_Map**: The file `data/known-confusions.json`, a JSON object whose keys are `sha256(ecosystem + ":" + normalizedName)` in lowercase hex and whose values are real package names.
- **Demo_Verdicts**: The 4 hand-written files in `demo/verdicts/`.
- **Hook_Formatter**: The `formatHookMessage` function in `packages/cli/src/index.ts`.

## Requirements

### Requirement 1: Rule evaluation

**User Story:** As a developer, I want one deterministic rule order, so that every surface returns the same verdict for the same signals.

#### Acceptance Criteria

1. WHEN the Judge receives signals, THE Judge SHALL apply the rules of the Rule_Table in table order and return the action and diagnosis of the first rule that matches.
2. THE Judge SHALL set the headline of each verdict to the headline of the matching row of the Rule_Table, with `{ecosystem}` replaced by `package.ecosystem`.
3. THE Judge SHALL export `POLICY_VERSION` with the value `0.3.0` and copy it into `Verdict.policyVersion`.
4. IF no rule from 1 to 9b matches, THEN THE Judge SHALL apply rule 10 and return ALLOW and LIVING with an empty reasons list.
5. THE Judge SHALL return a Verdict for any input and SHALL NOT throw.
6. THE Judge SHALL leave `packages/core/src/types.ts` unchanged.

### Requirement 2: Reasons

**User Story:** As a developer, I want short reasons ordered by importance, so that I see the cause first.

#### Acceptance Criteria

1. WHEN the verdict is not ALLOW, THE Judge SHALL return between 1 and 3 reasons.
2. THE Judge SHALL list first the summaries of the signals that made the deciding rule match, then the summaries of the other Unfavourable_Signals ordered decisive, strong, weak, and in provider order within one strength.
3. WHEN rule 2 decides, THE Judge SHALL build the first reason from the `MAL-` advisory ids found in the Evidence of the `osv.malware` signals.
4. IF a signal summary is blank, THEN THE Judge SHALL use a fixed plain-English sentence for that reason.

### Requirement 3: Suggestion

**User Story:** As a developer, I want a "Did you mean" fix, so that I know what to install instead.

#### Acceptance Criteria

1. WHEN a Suggested_Alternative exists in the Evidence of a `name` organ signal, THE Judge SHALL set `Verdict.suggestion` with `from` equal to `name`.
2. WHEN no `name` organ Suggested_Alternative exists and a `medium` organ signal carries one, THE Judge SHALL set `Verdict.suggestion` with `from` equal to `medium`.
3. IF the suggested name equals `package.normalizedName`, THEN THE Judge SHALL leave `Verdict.suggestion` unset.
4. WHERE the verdict is ALLOW, THE Judge SHALL leave `Verdict.suggestion` unset.

### Requirement 4: Seams

**User Story:** As a reader of the autopsy page, I want one stitch per organ that spoke, so that the page shows real findings.

#### Acceptance Criteria

1. THE Judge SHALL return one Seam for each organ that emitted at least one signal, using the worlds of the seam table of the Rules_File.
2. THE Judge SHALL order the seams in provider order: registry, osv, name, grimoire, ledger, clock, medium, eye.
3. THE Judge SHALL return no duplicate organ in `Verdict.seams`.

### Requirement 5: Name provider

**User Story:** As a developer, I want lookalike names flagged offline, so that typos and known confusions never pass as safe.

#### Acceptance Criteria

1. WHEN the hash `sha256(ecosystem + ":" + normalizedName)` is a key of the Confusion_Map, THE Name_Provider SHALL emit one `name.lookalike` signal of strength `strong`.
2. WHEN the normalized name is not in the Popular_List of its ecosystem and is at edit distance 1 from a name of that list and has at least 4 characters, or is at edit distance 2 from a name of that list and has at least 8 characters, THE Name_Provider SHALL emit one `name.lookalike` signal of strength `strong`. Shorter names are excluded to avoid false positives between short real names such as `ws` and `qs`.
3. THE Name_Provider SHALL attach to each signal an Evidence item labelled `suggested alternative` whose value is the matched real package.
4. IF the normalized name is in the Popular_List, THEN THE Name_Provider SHALL return an empty list.
5. IF the data given to the Name_Provider has a wrong shape or wrong types, THEN THE Name_Provider SHALL return an empty list and SHALL NOT throw.
6. THE Name_Provider SHALL emit only signals of organ `name` and make no network call, whatever the value of `ctx.offline`.
7. THE `createNameProvider` factory SHALL accept the Popular_List and the Confusion_Map as arguments, so that tests inject data. The default `nameProvider` SHALL use the data statically imported according to criterion 8.
8. THE Name_Provider SHALL import `data/popular-npm.json`, `data/popular-pypi.json` and `data/known-confusions.json` with static import statements.
9. THE Name_Provider source file `packages/core/src/providers/name.ts` SHALL contain none of the strings `fs`, `readFile` and `readFileSync`, and no import from `fs` or `node:fs`. A unit test SHALL read that file as text and verify this. The API build (esbuild, Vercel) is not run.
10. FOR ALL names in the Popular_List, THE Name_Provider SHALL return an empty list from the edit-distance check, including names at edit distance 1 or 2 from another name of the Popular_List (property tested with fast-check).

### Requirement 6: Reference data

**User Story:** As a maintainer, I want reference data that is real and hash-only, so that no ghost name appears in plaintext.

#### Acceptance Criteria

1. THE file `data/popular-npm.json` SHALL contain about 200 names of real, widely used npm packages.
2. THE file `data/popular-pypi.json` SHALL contain about 100 names of real, widely used PyPI packages, in normalized form.
3. THE Confusion_Map SHALL contain the entry for the npm confusion of the product brief, keyed by its hash.
4. THE repository files under `data/`, `packages/` and `.kiro/specs/s3-judge/` SHALL NOT contain the plaintext of that confused name.
5. THE tests SHALL use fictional package names only.

### Requirement 7: Correctness properties and demo agreement

**User Story:** As a team member, I want the invariants tested, so that the Judge cannot drift from the rules.

#### Acceptance Criteria

1. FOR ALL signal lists, THE Judge SHALL satisfy invariants I1, I2, I3, I4 and I8 and the addition "a decisive signal never gives ALLOW" of the Rules_File, section "Invariants".
2. WHEN `check` runs in demo mode on the 4 demo packages with the fixtures of `demo/fixtures` and `ctx.now` equal to 2026-11-30T00:00:00Z, THE Check SHALL return the same action and diagnosis as the matching Demo_Verdicts file.
3. THE test of criterion 2 SHALL read the Demo_Verdicts files and SHALL NOT write them or run `demo:build`.

### Requirement 8: Hook message suggestion lines

**User Story:** As a developer whose agent was blocked, I want the hook message to say which package to install instead, so that I can fix the command at once.

#### Acceptance Criteria

1. WHEN `verdict.suggestion` exists, THE Hook_Formatter SHALL output the line `Did you mean: <name>?` with no space before the question mark, where `<name>` is `verdict.suggestion.name`.
2. WHEN `verdict.suggestion` exists and the action is BLOCK, THE Hook_Formatter SHALL output the line `Fix: replace <package> with <name>, then retry.` directly after the `Did you mean: <name>?` line, where `<package>` is `verdict.package.name`.
3. THE Hook_Formatter SHALL output at most 5 lines in total.
4. IF `verdict.suggestion` does not exist, THEN THE Hook_Formatter SHALL keep its current output, without a `Did you mean` line.
5. THE Hook_Formatter SHALL be covered by a unit test in `packages/cli/test/check.test.ts` that checks the two lines of criteria 1 and 2 and the 5-line limit.
