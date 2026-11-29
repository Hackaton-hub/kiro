# Implementation Plan: s5-clock

## Overview

The Clock is a `SignalProvider` in `packages/core/src/providers/clock.ts` (TypeScript). It compares the creation date of a package with the training cutoff of the suggesting model and emits one weak `clock.born_after_cutoff` signal. The plan starts with the sourced data, then fixtures, then the provider in two steps (pure helpers, then file readers and `collect`), then unit tests and one property test per design property, and ends with a `pnpm test` and `pnpm lint` checkpoint. `packages/core/src/types.ts` is not touched.

## Tasks

- [x] 1. Verify cutoffs and create the sourced data file
  - [x] 1.1 Verify model cutoffs by web search and create `data/clock.json`
    - For each Seance model (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`), search for the training cutoff stated on an official provider page (OpenAI, Alibaba Qwen, or their official docs and model cards).
    - Keep a row only when the official page states the cutoff. Never estimate, infer from release dates, or use third-party sites, blogs or news as the source.
    - Omit any Seance model whose cutoff cannot be verified. Also confirm that `qwen/qwen3.8-27b` exists officially before adding it.
    - If no Seance model can be verified, add at least one verified row of another officially documented model so a default exists.
    - Write `data/clock.json` as a JSON array of `{ model, provider, cutoff, source }`, with `cutoff` as `YYYY-MM` and `source` as the `https` URL of the official page.
    - Record the omitted models and the reason in `docs/decisions.md` (English).
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.5_

- [x] 2. Create the Clock fixtures
  - [x] 2.1 Create the fixture Clock_Data and registry fixtures
    - Create `demo/fixtures/clock/clock.json` with rows of known cutoffs, including at least two models with different cutoffs. Use `example.invalid` style sources.
    - Create `demo/fixtures/registry/npm__demo-clock-old.json` (created before the fixture cutoff), `npm__demo-clock-new.json` (after), `npm__demo-clock-no-created.json` (no `time.created`) and `npm__demo-clock-bad-created.json` (`"not-a-date"`).
    - Use the existing wrapper shape `{ "status", "weeklyDownloads", "body": { "time": { "created" } } }`. Fixtures are harmless fake packages.
    - _Requirements: 8.1, 7.5_

- [x] 3. Implement the Clock provider
  - [x] 3.1 Implement the pure helpers and `buildSignal`
    - In `packages/core/src/providers/clock.ts`, export `CutoffRow`, `DEFAULT_CLOCK_DATA_PATH`, `cutoffEnd`, `validRows`, `selectRow`, `isAfterCutoff` and `buildSignal`.
    - `cutoffEnd` accepts only `^\d{4}-(0[1-9]|1[0-2])$` and returns the last millisecond of the month in UTC.
    - `selectRow` prefers an exact `model` match, else the greatest `cutoff`, ties keep file order.
    - `buildSignal` returns `clock.born_after_cutoff`, organ `clock`, strength `weak`, a one-sentence summary naming the package, creation day and cutoff month, and two Evidence items (cutoff with the row `source`, creation date with the fixture path) with `observedAt` equal to `ctx.now.toISOString()`.
    - Import `CheckContext`, `PackageRef`, `Signal`, `SignalProvider` from `../types.js`. Define no local type equivalents.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 4.5, 7.1, 7.2, 7.4, 7.5_

  - [x] 3.2 Implement file readers, `collect` and the provider export
    - Add `loadClockData(path)` (returns `[]` on any read, parse or shape problem, using `validRows`) and `readCreationDate(ref, ctx)` (reads `fixturePath(ctx.fixturesDir, ref.ecosystem, ref.normalizedName)` from `../seance/existenceChecker.js`, takes `body.time.created` then `time.created`, returns `undefined` when missing or unparseable).
    - Export `ClockProviderOptions`, `clockProviderFactory(options)` and `clockProvider`. `collect` wraps everything in one `try/catch` and returns `[]` on any error, without `fixturesDir`, without rows, or without a creation date.
    - Make no network call, never use `fetch`. Use `ref.normalizedName` only, no other normalization.
    - Confirm `clockProvider` is picked up by `packages/core/test/smoke.test.ts` and by the Judge wiring that already references the `clock` organ. Add an export only if the provider index requires one.
    - _Requirements: 1.1, 1.3, 1.4, 3.1, 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 5.1, 5.2, 5.3, 5.4, 7.1, 7.3_

- [x] 4. Test the Clock
  - [x] 4.1 Write unit tests for the provider
    - Create `packages/core/test/providers/clock.test.ts` using only `demo/fixtures/` and `clockDataPath`.
    - Cover: `organ` equals `clock`; the four registry fixtures (old, new, no-created, bad-created); missing Registry_Document; missing, empty and malformed Clock_Data; `ctx.model` exact match, absent and unknown; lookup by `normalizedName` and not `name`; `ctx.offline` true with no `fixturesDir` returns `[]`; a spy on `globalThis.fetch` is never called for `offline` true and false; a package created on the last day of the cutoff month is not flagged.
    - Add a schema check of the real `data/clock.json`: array, four string fields, `YYYY-MM`, `https` source, at least one row.
    - _Requirements: 1.1, 1.3, 1.4, 3.1, 3.2, 3.3, 4.1, 4.2, 4.3, 4.4, 5.1, 5.3, 6.1, 6.3, 6.6, 7.3, 8.2_

  - [x]* 4.2 Write property test for the cutoff threshold
    - Create `packages/core/test/providers/clock.property.test.ts` with temp fixture directories under the OS temp dir.
    - **Property 1: Cutoff threshold decides the signal**
    - Tag: `Feature: s5-clock, Property 1: Cutoff threshold decides the signal`. At least 100 runs.
    - **Validates: Requirements 1.3, 1.4, 8.3**

  - [x]* 4.3 Write property test for signal shape and evidence
    - **Property 2: Emitted signals are well formed and cite their source**
    - Tag: `Feature: s5-clock, Property 2: Emitted signals are well formed and cite their source`.
    - **Validates: Requirements 1.2, 1.5, 2.1, 2.2, 2.3, 2.4, 7.4**

  - [x]* 4.4 Write property test for row selection
    - **Property 3: Row selection**
    - Tag: `Feature: s5-clock, Property 3: Row selection`.
    - **Validates: Requirements 3.1, 3.2, 3.3**

  - [x]* 4.5 Write property test for cutoff validation
    - **Property 4: Cutoff validation**
    - Tag: `Feature: s5-clock, Property 4: Cutoff validation`.
    - **Validates: Requirements 4.5, 6.1**

  - [x]* 4.6 Write property test for never throwing and silence without data
    - **Property 5: Collect never throws and stays silent without reliable data**
    - Tag: `Feature: s5-clock, Property 5: Collect never throws and stays silent without reliable data`. Use arbitrary `time.created` and `ctx.model` values.
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.6, 4.7, 5.3, 8.4**

- [x] 5. Final checkpoint - run `pnpm test` and `pnpm lint`
  - Run `pnpm test` and `pnpm lint` at the repository root and fix any failure in the Clock code, fixtures or tests.
  - Confirm `packages/core/src/types.ts` has no diff.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 7.2, 8.5_

## Notes

- Tasks marked with `*` are optional property tests and can be skipped for a faster MVP. The unit tests in 4.1 are required.
- Task 1.1 needs web access and a human check of each source page (Requirements 6.2, 6.4, 6.5 are verified in review).
- Never add a cutoff that is not stated on an official provider page.
- The Clock makes no network call. The web search in task 1.1 is a one-time authoring step and is not part of the provider.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1"] },
    { "id": 1, "tasks": ["3.2"] },
    { "id": 2, "tasks": ["4.1"] },
    { "id": 3, "tasks": ["4.2"] },
    { "id": 4, "tasks": ["4.3"] },
    { "id": 5, "tasks": ["4.4"] },
    { "id": 6, "tasks": ["4.5"] },
    { "id": 7, "tasks": ["4.6"] }
  ]
}
```
