# Requirements Document

## Introduction

The Clock is the signal provider that detects a package created after the training cutoff of the model that suggested it. A model cannot have seen such a package, so the name was probably invented or the package was registered afterwards. The Clock exports `clockProvider` from `packages/core/src/providers/clock.ts`, reads officially sourced cutoff dates from `data/clock.json`, and emits only the `clock.born_after_cutoff` signal with strength `weak`. The Clock makes no network call. Only the Judge turns signals into a verdict. `packages/core/src/types.ts` stays unchanged.

## Glossary

- **Clock**: The signal provider `clockProvider` for the `clock` organ, implemented in `packages/core/src/providers/clock.ts`.
- **Clock_Data**: The file `data/clock.json`, an array of Cutoff_Rows.
- **Cutoff_Row**: A record `{ model, provider, cutoff, source }` in Clock_Data. `cutoff` has the format `YYYY-MM`. `source` is the URL of an official page of the model provider.
- **Cutoff_Date**: The last instant of the month given by the `cutoff` field of a Cutoff_Row.
- **Seance_Models**: The three default Seance_Config models `openai/gpt-oss-120b`, `openai/gpt-oss-20b` and `qwen/qwen3.8-27b`.
- **Selected_Row**: The Cutoff_Row the Clock uses for one check. It is the row whose `model` equals `ctx.model`. When `ctx.model` is absent or matches no row, it is the row with the most recent `cutoff`.
- **Registry_Document**: The registry metadata of a package, read from `<ctx.fixturesDir>/registry/<ecosystem>__<normalizedName>.json`. Its `time.created` field holds the creation timestamp.
- **Creation_Date**: The value of `time.created` in the Registry_Document, parsed as an ISO 8601 timestamp.
- **Check_Context**: The `CheckContext` object passed to `collect`.
- **Package_Ref**: The `PackageRef` object passed to `collect`.
- **Clock_Fixtures**: Fixture files under `demo/fixtures/` used by Clock tests and demo mode.

## Requirements

### Requirement 1: Emit the born-after-cutoff signal

**User Story:** As a developer using an AI agent, I want to be told when a package was created after the suggesting model's training cutoff, so that I can review names the model could not have known.

#### Acceptance Criteria

1. THE Clock SHALL export `clockProvider` from `packages/core/src/providers/clock.ts` as a `SignalProvider` with `organ` equal to `clock`.
2. THE Clock SHALL emit only signals whose `id` equals `clock.born_after_cutoff` and whose `organ` equals `clock`.
3. WHEN the Creation_Date is later than the Cutoff_Date of the Selected_Row, THE Clock SHALL return exactly one signal with `id` equal to `clock.born_after_cutoff` and `strength` equal to `weak`.
4. WHEN the Creation_Date is equal to or earlier than the Cutoff_Date of the Selected_Row, THE Clock SHALL return an empty list.
5. THE Clock SHALL set the `summary` of the emitted signal to one English sentence that names the package, the Creation_Date and the cutoff month.

### Requirement 2: Cite the cutoff source

**User Story:** As a maintainer, I want every emitted signal to cite the source of the cutoff date, so that each verdict can be checked against an official page.

#### Acceptance Criteria

1. THE Clock SHALL include at least one Evidence item in every emitted signal.
2. THE Clock SHALL set the `source` of one Evidence item to the `source` URL of the Selected_Row.
3. THE Clock SHALL set the `observedAt` of every Evidence item to the ISO 8601 form of `ctx.now`.
4. THE Clock SHALL include one Evidence item whose `value` is the `cutoff` of the Selected_Row and one Evidence item whose `value` is the Creation_Date in ISO 8601 form.

### Requirement 3: Select the model cutoff

**User Story:** As a developer, I want the Clock to pick the right cutoff for the suggesting model, so that the signal matches the model that invented the name.

#### Acceptance Criteria

1. WHEN `ctx.model` equals the `model` of a Cutoff_Row, THE Clock SHALL use that Cutoff_Row as the Selected_Row.
2. WHEN `ctx.model` is absent, THE Clock SHALL use the Cutoff_Row with the most recent `cutoff` as the Selected_Row.
3. IF `ctx.model` is present and matches no Cutoff_Row, THEN THE Clock SHALL use the Cutoff_Row with the most recent `cutoff` as the Selected_Row.

### Requirement 4: Stay silent without reliable data

**User Story:** As a maintainer, I want the Clock to stay silent when it lacks reliable data, so that a missing date never produces a false signal.

#### Acceptance Criteria

1. IF the Registry_Document is missing, THEN THE Clock SHALL return an empty list.
2. IF `time.created` is missing from the Registry_Document, THEN THE Clock SHALL return an empty list.
3. IF `time.created` cannot be parsed as a valid date, THEN THE Clock SHALL return an empty list.
4. IF Clock_Data is missing, unreadable, or contains no valid Cutoff_Row, THEN THE Clock SHALL return an empty list.
5. IF a Cutoff_Row has a `cutoff` that does not match `YYYY-MM` with a month from 01 to 12, THEN THE Clock SHALL ignore that Cutoff_Row.
6. IF an error occurs during `collect`, THEN THE Clock SHALL return an empty list.
7. THE Clock SHALL return a resolved promise from `collect` for every input, without throwing.

### Requirement 5: Make no network call

**User Story:** As a security reviewer, I want the Clock to make no network call, so that demo mode and tests stay offline and the check cannot leak package names.

#### Acceptance Criteria

1. THE Clock SHALL make no outgoing network call, whether `ctx.offline` is true or false.
2. WHILE `ctx.offline` is true, THE Clock SHALL read only Clock_Data and files under `ctx.fixturesDir`.
3. IF `ctx.offline` is true and `ctx.fixturesDir` is undefined, THEN THE Clock SHALL return an empty list.
4. THE Clock SHALL not install, import, require or execute any package being analysed.

### Requirement 6: Keep sourced cutoff data

**User Story:** As a maintainer, I want Clock_Data to contain only officially sourced rows, so that no cutoff date rests on a guess.

#### Acceptance Criteria

1. THE Clock_Data SHALL be a JSON array in which every Cutoff_Row has the string fields `model`, `provider`, `cutoff` and `source`.
2. THE Clock_Data SHALL set the `cutoff` of every Cutoff_Row to a `YYYY-MM` value stated on the page at its `source` URL.
3. THE Clock_Data SHALL set the `source` of every Cutoff_Row to an `https` URL on an official domain of the model provider.
4. WHEN a Seance_Model has a cutoff stated on an official provider page, THE Clock_Data SHALL contain a Cutoff_Row for that Seance_Model.
5. IF the cutoff of a Seance_Model cannot be verified on an official provider page, THEN THE Clock_Data SHALL omit that Seance_Model.
6. THE Clock_Data SHALL contain at least one Cutoff_Row so that the most recent cutoff exists as a default.

### Requirement 7: Respect the shared contract

**User Story:** As a team member, I want the Clock to respect the shared contract and conventions, so that the other organs and the Judge keep working unchanged.

#### Acceptance Criteria

1. THE Clock SHALL import `CheckContext`, `PackageRef`, `Signal` and `SignalProvider` from `packages/core/src/types.ts` and define no local equivalent.
2. THE Clock SHALL leave `packages/core/src/types.ts` unchanged.
3. THE Clock SHALL use `normalizedName` from the Package_Ref and define no other name normalization.
4. THE Clock SHALL emit signals without a verdict, an action or a diagnosis.
5. THE Clock SHALL write all code, comments, identifiers, fixtures, Clock_Data and test names in English.

### Requirement 8: Test the Clock

**User Story:** As a maintainer, I want unit and property-based tests for the Clock, so that its behavior stays correct and offline.

#### Acceptance Criteria

1. THE Clock_Fixtures SHALL contain Registry_Documents under `demo/fixtures/registry/` and any Clock_Data fixture under `demo/fixtures/clock/`, with a creation date before the cutoff, a creation date after the cutoff, a missing `time.created`, and an unparseable `time.created`.
2. THE Clock tests SHALL cover the cases of Requirements 1 to 5 using only Clock_Fixtures and make no real network call.
3. THE Clock tests SHALL include a fast-check property stating that, for any Creation_Date later than the Cutoff_Date of the Selected_Row, `collect` returns a `clock.born_after_cutoff` signal, and for any Creation_Date equal to or earlier than that Cutoff_Date, `collect` returns an empty list.
4. THE Clock tests SHALL include a fast-check property stating that `collect` resolves without throwing for arbitrary `time.created` values and arbitrary `ctx.model` values.
5. WHEN `pnpm test` and `pnpm lint` run at the repository root, THE Clock SHALL pass both commands with no failure.
