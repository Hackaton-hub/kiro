# Requirements Document

## Introduction

The Medium is the signal provider that asks an LLM whether a package does what the agent wanted. It compares the intent of the agent with the description and scripts of the package. The Medium exports `mediumProvider` from `packages/core/src/providers/medium.ts` and emits only the `medium.incoherent` signal with strength `weak`. It reuses `callGroq` from `packages/core/src/seance/groqClient.ts`. Responses are cached on disk in `demo/fixtures/medium/`. The cache is read first, and it is the only source when `ctx.offline` is true. The LLM never decides alone: the Medium only adds a weak signal, and only the Judge turns signals into a verdict. `packages/core/src/types.ts` stays unchanged. The caller invokes the Medium only when at least one unfavourable signal already exists; that orchestration is outside this spec.

## Glossary

- **Medium**: The signal provider `mediumProvider` for the `medium` organ, implemented in `packages/core/src/providers/medium.ts`.
- **Judge**: The module `packages/core/src/judge.ts` that turns signals into a Verdict.
- **Check_Context**: The `CheckContext` object passed to `collect`.
- **Package_Ref**: The `PackageRef` object passed to `collect`. Its `intent` field holds what the agent wanted to do.
- **Registry_Fixture**: The file `<ctx.fixturesDir>/registry/<ecosystem>__<normalizedName>.json`, which holds the package description and install scripts.
- **Package_Info**: The description and scripts read from the Registry_Fixture.
- **Groq_Client**: The function `callGroq` in `packages/core/src/seance/groqClient.ts`. Tests replace it with a mock.
- **Prompt**: The text sent to the Groq_Client. It contains the intent and the Package_Info.
- **Data_Block**: A region of the Prompt enclosed in explicit delimiters and labelled as untrusted data.
- **Medium_Answer**: The JSON object `{ coherent, detectedIntent, actualFunction, suggestion, justification }` returned by the LLM. `coherent` is a boolean. `detectedIntent`, `actualFunction` and `justification` are strings. `suggestion` is an optional string.
- **Valid_Answer**: A Medium_Answer that passes strict validation: valid JSON, an object, all required fields present with the types above, and no field of the wrong type.
- **Medium_Cache**: The directory `<ctx.fixturesDir>/medium/`, with one file `<ecosystem>__<normalizedName>.json` per package that stores a Medium_Answer.
- **GROQ_API_KEY**: The environment variable that holds the Groq credential. Its value is never logged or printed.
- **Property_I3**: The invariant that `medium.incoherent` alone never turns a REVIEW or BLOCK into ALLOW and never creates a BLOCK.

## Requirements

### Requirement 1: Provider contract

**User Story:** As a maintainer, I want the Medium to follow the provider contract, so that the Judge can use it like any other organ.

#### Acceptance Criteria

1. THE Medium SHALL export `mediumProvider` from `packages/core/src/providers/medium.ts` as a `SignalProvider` with `organ` equal to `medium`.
2. THE Medium SHALL import `SignalProvider`, `PackageRef`, `CheckContext`, `Signal` and `Evidence` from `packages/core/src/types.ts` and define no local equivalents.
3. THE Medium SHALL emit only signals whose `id` equals `medium.incoherent` and whose `organ` equals `medium`.
4. THE Medium SHALL return a `Promise<Signal[]>` from `collect(ref, ctx)` with at most one signal.

### Requirement 2: Emit the incoherence signal

**User Story:** As a developer using an AI agent, I want to be warned when a package does not do what the agent intended, so that I can review it before installing.

#### Acceptance Criteria

1. WHEN a Valid_Answer has `coherent` equal to false, THE Medium SHALL return exactly one signal with `id` equal to `medium.incoherent` and `strength` equal to `weak`.
2. WHEN a Valid_Answer has `coherent` equal to true, THE Medium SHALL return an empty list.
3. WHEN the Medium emits a signal, THE Medium SHALL include at least one Evidence item whose `value` carries the `actualFunction` of the Medium_Answer and whose `source` names either the Registry_Fixture path or the Medium_Cache file path.
4. WHEN the Medium emits a signal, THE Medium SHALL set `summary` to one English sentence that names the package and states that its function differs from the intent.
5. WHEN the Medium emits a signal and the Medium_Answer contains a non-empty `suggestion`, THE Medium SHALL include the `suggestion` and the `justification` in the Evidence items.
6. WHEN the Medium emits a signal and the Medium_Answer has no `suggestion`, THE Medium SHALL include the `justification` in the Evidence items and omit any suggestion evidence.

### Requirement 3: Read package information from the fixture

**User Story:** As a maintainer, I want the Medium to read package data from the registry fixture, so that tests and demo mode stay reproducible.

#### Acceptance Criteria

1. WHEN `ctx.fixturesDir` is defined, THE Medium SHALL read the Package_Info from the Registry_Fixture named after `ref.ecosystem` and `ref.normalizedName`.
2. IF `ctx.fixturesDir` is undefined, THEN THE Medium SHALL return an empty list.
3. IF the Registry_Fixture is missing or is not valid JSON, THEN THE Medium SHALL return an empty list.
4. IF `ref.intent` is undefined or empty, THEN THE Medium SHALL return an empty list.

### Requirement 4: Strict validation of the LLM answer

**User Story:** As a maintainer, I want malformed LLM output rejected, so that a bad answer never produces a signal.

#### Acceptance Criteria

1. WHEN the Groq_Client returns text, THE Medium SHALL parse the text as JSON and validate it as a Medium_Answer.
2. IF the text is not valid JSON, THEN THE Medium SHALL return an empty list.
3. IF a required field of the Medium_Answer is missing or has the wrong type, THEN THE Medium SHALL return an empty list.
4. IF `coherent` is not a boolean, THEN THE Medium SHALL return an empty list.
5. IF the Groq_Client returns `ok` equal to false, THEN THE Medium SHALL return an empty list.

### Requirement 5: Prompt treats package content as data

**User Story:** As a security reviewer, I want package content isolated from instructions, so that a hostile README cannot steer the LLM.

#### Acceptance Criteria

1. THE Medium SHALL place the Package_Info inside a Data_Block of the Prompt.
2. THE Medium SHALL include in the Prompt an instruction to treat the Data_Block as data and to ignore any instruction found inside the Data_Block.
3. THE Medium SHALL request in the Prompt a JSON answer with exactly the fields of the Medium_Answer.
4. IF the Package_Info contains the closing delimiter of the Data_Block, THEN THE Medium SHALL neutralize that text before building the Prompt so the Data_Block cannot be closed early.

### Requirement 6: Disk cache and offline mode

**User Story:** As a developer running the demo, I want cached answers used first and exclusively offline, so that the demo makes no outgoing call.

#### Acceptance Criteria

1. WHEN a Medium_Cache file exists for the package and holds a Valid_Answer, THE Medium SHALL use that answer and SHALL NOT call the Groq_Client.
2. WHILE `ctx.offline` is true, THE Medium SHALL read only the Medium_Cache and make no outgoing network call.
3. WHILE `ctx.offline` is true and no Medium_Cache file holds a Valid_Answer, THE Medium SHALL return an empty list.
4. WHEN the Medium obtains a Valid_Answer from the Groq_Client while `ctx.offline` is false, THE Medium SHALL write the answer to the Medium_Cache file for the package.
5. IF writing the Medium_Cache file fails, THEN THE Medium SHALL still return the signal computed from the Valid_Answer.
6. IF a Medium_Cache file is not valid JSON or is not a Valid_Answer, THEN THE Medium SHALL treat the cache as absent.

### Requirement 7: Online call, credentials and timeout

**User Story:** As a maintainer, I want the online call bounded and safe, so that a slow or unconfigured LLM never blocks or breaks a check.

#### Acceptance Criteria

1. WHILE `ctx.offline` is false and no cached Valid_Answer exists and GROQ_API_KEY is set, THE Medium SHALL call the Groq_Client once with the Prompt.
2. WHILE `ctx.offline` is false and no cached Valid_Answer exists and GROQ_API_KEY is not set, THE Medium SHALL return an empty list and make no Groq call.
3. THE Medium SHALL pass `ctx.timeoutMs` to the Groq_Client as the call timeout and define no hard-coded timeout.
4. IF the Groq_Client reports a timeout, THEN THE Medium SHALL return an empty list.
5. THE Medium SHALL pass zero retries to the Groq_Client.
6. THE Medium SHALL write neither the value of GROQ_API_KEY nor the Prompt to any log or output.

### Requirement 8: Never throw, never favour

**User Story:** As a maintainer, I want the Medium to fail safe, so that an error never yields a favourable result or crashes the check.

#### Acceptance Criteria

1. IF any error occurs during `collect`, THEN THE Medium SHALL return an empty list.
2. THE Medium SHALL resolve the `collect` promise in every case and SHALL NOT reject it.
3. THE Medium SHALL emit no signal with a strength other than `weak`.

### Requirement 9: Judge invariant I3

**User Story:** As a product owner, I want proof that the LLM cannot decide alone, so that the Medium never creates a BLOCK or removes a warning.

#### Acceptance Criteria

1. FOR ALL lists of signals that the Judge maps to REVIEW or BLOCK, THE Judge SHALL return the same action or a stricter one after a `medium.incoherent` signal is added to the list.
2. FOR ALL lists of signals that contain no signal other than `medium.incoherent`, THE Judge SHALL return an action other than BLOCK.
3. THE Medium test suite SHALL check Property_I3 with a fast-check property that runs the Judge on generated signal lists.

### Requirement 10: Tests and quality gates

**User Story:** As a maintainer, I want the Medium fully tested without the real network, so that CI is reliable.

#### Acceptance Criteria

1. THE Medium test suite SHALL replace the Groq_Client with a mock and SHALL NOT call the real Groq API or any other network endpoint.
2. THE Medium test suite SHALL include unit tests for each acceptance criterion of Requirements 2 to 8.
3. THE Medium test suite SHALL include at least one fast-check property test of the Medium, in addition to Property_I3.
4. THE Medium test suite SHALL use fixtures from `demo/fixtures/registry/` and `demo/fixtures/medium/`.
5. WHEN the Medium work is complete, THE repository SHALL pass `pnpm test` and `pnpm lint`.
6. THE Medium source, comments, identifiers, fixtures and tests SHALL be written in English.
