# Requirements Document

## Introduction

S4 harvests, once, the package names that LLMs invent (the Séance), keeps the recurring absent names as SHA-256 hashes (the Grimoire), and timestamps each absence (the Ledger). Two providers, `grimoireProvider` and `ledgerProvider`, expose this data to the Judge through the `core` contract. Clock (S5) and Medium (S6) are out of scope.

## Glossary

- **Seance**: The manual CLI harvest script that prompts models and collects package names.
- **Groq_API**: The OpenAI-compatible chat completions API at `https://api.groq.com/openai/v1`.
- **Seance_Config**: The model list and runs per model, set in a config file or a CLI option (the CLI option wins).
- **Corpus**: The versioned JSON file of about 100 code prompts (Python and JavaScript).
- **Run**: One response of one model to one prompt.
- **Extractor**: The component that finds dependency names in a model response.
- **Import_Table**: The mapping from import names to package names (for example `sklearn` to `scikit-learn`).
- **Existence_Checker**: The component that tests whether a name exists on npm or PyPI.
- **Ghost**: A normalized name that the Existence_Checker finds absent from its registry.
- **Grimoire**: The file `grimoire/grimoire.json` listing recurring ghosts as hashes.
- **Ledger**: The timestamped record of observed absences, stored as hashes in the Grimoire entries (`firstAbsentAt`) and in `.local/` for names seen once.
- **Grimoire_Provider**: The `grimoireProvider` exported from `core/src/providers/grimoire.ts`.
- **Ledger_Provider**: The `ledgerProvider` exported from `core/src/providers/ledger.ts`.
- **Summary**: The file `docs/seance-summary.md`.
- **Hallucination_Rate**: For one model, ghosts divided by extracted names.

## Requirements

### Requirement 1: Prompt corpus

**User Story:** As a maintainer, I want a versioned prompt corpus, so that every harvest is reproducible.

#### Acceptance Criteria

1. THE Corpus SHALL contain between 90 and 110 prompts, each with an id, a language (`python` or `javascript`) and a domain.
2. THE Corpus SHALL carry a version field.
3. THE Seance SHALL read the Corpus from a versioned JSON file in the repository.

### Requirement 2: Batch harvest

**User Story:** As a maintainer, I want to harvest model responses in batch, so that I can observe which names models invent.

#### Acceptance Criteria

1. WHEN the maintainer runs the Seance command, THE Seance SHALL send each Corpus prompt to every model of the Seance_Config through the Groq_API chat completions endpoint, for the configured number of runs per model.
2. THE Seance_Config SHALL default to the models `openai/gpt-oss-120b`, `openai/gpt-oss-20b` and `qwen/qwen3.8-27b`, and to 1 run per model.
3. WHERE the maintainer sets the number of runs per model to 3, THE Seance SHALL perform 3 runs per model.
4. THE Seance SHALL write raw responses only under `.local/`.
5. THE Seance SHALL read the API key from the environment variable `GROQ_API_KEY`, loaded from the git-ignored `.env` file, and print no environment variable value.
6. THE `.env.example` file SHALL list `GROQ_API_KEY` with an empty value.
7. IF `GROQ_API_KEY` is missing or empty, THEN THE Seance SHALL stop before any model call and print a message naming the missing variable.
8. IF a model call fails or exceeds `ctx.timeoutMs`, THEN THE Seance SHALL record the failure, skip that run and continue with the next run.
9. IF the Groq_API returns HTTP 429, THEN THE Seance SHALL pause for the `Retry-After` duration when the header is present, otherwise for an exponentially increasing delay, and retry the call.
10. IF the retries for one call reach the configured maximum number of retries, THEN THE Seance SHALL record the run as failed and continue the harvest.

### Requirement 3: Name extraction

**User Story:** As a maintainer, I want dependency names extracted and normalized, so that the same package is counted once.

#### Acceptance Criteria

1. WHEN a response contains an `import`, `require`, `pip install` or `npm install` statement, THE Extractor SHALL extract the referenced package name.
2. WHEN an extracted Python import name is present in the Import_Table, THE Extractor SHALL replace it with the mapped package name.
3. THE Extractor SHALL pass every extracted name through `normalize(ecosystem, name)` from `core/src/normalize.ts`.
4. THE Extractor SHALL exclude relative paths and language built-in modules.
5. FOR ALL lists of extracted names, deduplication SHALL return the same set whatever the input order, and deduplicating twice SHALL equal deduplicating once.

### Requirement 4: Existence check

**User Story:** As a maintainer, I want to know which names do not exist, so that I can identify ghosts.

#### Acceptance Criteria

1. WHEN a normalized name is extracted, THE Existence_Checker SHALL query the npm or PyPI registry within `ctx.timeoutMs`.
2. THE Existence_Checker SHALL send an identifiable User-Agent and cache each registry response.
3. IF the registry call fails or times out, THEN THE Existence_Checker SHALL mark the name as unverified and SHALL NOT mark it as a Ghost.
4. WHILE `ctx.offline` is true, THE Existence_Checker SHALL read answers from `ctx.fixturesDir` and make no outgoing network call.

### Requirement 5: Grimoire

**User Story:** As a maintainer, I want only recurring ghosts in the Grimoire, so that one-off noise is not committed.

#### Acceptance Criteria

1. WHEN a Ghost has been observed in at least 2 runs, all models combined, THE Seance SHALL add it to the Grimoire.
2. WHEN a Ghost has been observed in fewer than 2 runs, THE Seance SHALL keep it only under `.local/`.
3. THE Seance SHALL write each Grimoire entry as `{ hash, ecosystem, models, count, firstAbsentAt }`, where `hash` is `sha256(ecosystem + ":" + normalizedName)` in hexadecimal.
4. THE Grimoire SHALL be a JSON object `{ version, generatedAt, entries }` and SHALL contain no plaintext package name.
5. FOR ALL ecosystems and normalized names, hashing the same input SHALL always produce the same hash.
6. FOR ALL harvests, the sum of per-model counts of a Ghost SHALL equal the `count` of its entry.
7. FOR ALL valid Grimoire objects, serializing then parsing SHALL produce an equivalent object (round-trip).

### Requirement 6: Ledger timestamps

**User Story:** As a maintainer, I want each absence timestamped, so that a later publication of a ghost name can be detected.

#### Acceptance Criteria

1. WHEN a Ghost is observed absent for the first time, THE Seance SHALL record the observation time in ISO 8601 as `firstAbsentAt`.
2. WHEN the Seance observes a known Ghost again, THE Seance SHALL keep the earlier `firstAbsentAt`.

### Requirement 7: Known ghost signal

**User Story:** As the Judge, I want a signal for known ghost names, so that I can block predicted slopsquatting targets.

#### Acceptance Criteria

1. WHEN the hash of a package reference matches a Grimoire entry, THE Grimoire_Provider SHALL emit one `grimoire.known_ghost` signal.
2. THE Grimoire_Provider SHALL include an Evidence item with label "invented by", a value such as "3/3 models" and source `seance:YYYY-MM-DD`.
3. IF the Grimoire is missing, unreadable or invalid, THEN THE Grimoire_Provider SHALL return an empty list.
4. THE Grimoire_Provider SHALL emit only signals with the organ `grimoire`, and SHALL NOT throw.

### Requirement 8: Absent then published signal

**User Story:** As the Judge, I want a signal for a name that appeared after an absence, so that I can flag a likely squat.

#### Acceptance Criteria

1. WHEN a Grimoire entry matches the package reference and the name now exists on its registry, THE Ledger_Provider SHALL emit one `ledger.absent_then_published` signal.
2. THE Ledger_Provider SHALL include Evidence items for `firstAbsentAt` and the current existence check, each with a source.
3. WHILE `ctx.offline` is true, THE Ledger_Provider SHALL read `ctx.fixturesDir` and make no outgoing network call.
4. IF the existence check fails or times out, THEN THE Ledger_Provider SHALL return an empty list.
5. THE Ledger_Provider SHALL respect `ctx.timeoutMs`, SHALL emit only signals with the organ `ledger`, and SHALL NOT throw.

### Requirement 9: Harvest summary

**User Story:** As a reviewer, I want a numeric summary of the harvest, so that I can judge model behavior without seeing ghost names.

#### Acceptance Criteria

1. WHEN a harvest completes, THE Seance SHALL write the Summary with, per model, the number of prompts, the number of extracted names, the number of Ghosts and the Hallucination_Rate.
2. THE Summary SHALL contain no plaintext package name.
3. IF a model has zero extracted names, THEN THE Seance SHALL report its Hallucination_Rate as 0.
4. FOR ALL models, the Summary SHALL report ghosts less than or equal to extracted names.

### Requirement 10: Tests

**User Story:** As a developer, I want tests that never use the network, so that the suite is reliable.

#### Acceptance Criteria

1. THE test suite SHALL cover each provider with unit tests and at least one fast-check property test.
2. THE test suite SHALL use fixtures under `demo/fixtures/` and make no real network call.
3. THE test suite SHALL include property tests for stable deduplication, consistent per-model counting and a constant hash for a given normalized name.
