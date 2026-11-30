# Implementation Plan: s8-autopsy-page

## Overview

TypeScript, Vite, no framework, in `apps/web`. Milestone 1 (tasks 1 to 6) ends when the verdict card shows for the three examples and `pnpm lint` and `pnpm test` pass. Milestone 3 (task 8) is detailed. Milestones 2 and 4 are short sketches, to be detailed later.

## Tasks

### MILESTONE 1: verdict card for 3 examples

- [x] 1. Set up apps/web
  - [x] 1.1 Add dependencies and update the lockfile
    - Add `@phantom/core` as `workspace:*`, plus `vitest`, `fast-check` and `happy-dom` to `apps/web/package.json`
    - Run `pnpm install` and commit the updated `pnpm-lock.yaml` (CI uses `--frozen-lockfile`)
    - _Requirements: 9.1_
  - [x] 1.2 Add `vite-env.d.ts` and fix `index.html`
    - Create `apps/web/src/vite-env.d.ts` with `/// <reference types="vite/client" />`
    - Set `lang="en"` on `<html>` in `apps/web/index.html` and keep the `#app` mount
    - _Requirements: 3.12, 9.1_

- [x] 2. Create the demo verdict files in `demo/verdicts/`
  - All files conform to `Verdict` from `packages/core/src/types.ts`: `contractVersion` `"1.0.0"`, `demo: true`, headline of at most 80 characters, at least one Evidence per signal
  - [x] 2.1 Write `npm__demo-healthy-lib.json`
    - ALLOW / LIVING, with exactly 1 reason, so requirement 1.7 holds unchanged (the Judge returns 0 reasons for ALLOW, which I8 allows, but this fixture keeps 1)
    - _Requirements: 1.1, 1.2, 1.6, 1.7_
  - [x] 2.2 Write `npm__demo-ghost-lib.json`
    - BLOCK / GHOST, one `registry.not_found` signal, suggestion `demo-healthy-lib`, 1 to 3 reasons
    - _Requirements: 1.1, 1.3, 1.6, 1.7_
  - [x] 2.3 Write `npm__demo-possessed-lib.json`
    - BLOCK / POSSESSED, one `eye.install_script` and one `eye.network` signal
    - Each Evidence names file and line, for example `scripts/postinstall.js:3`
    - _Requirements: 1.1, 1.4, 1.5, 1.6, 1.7_

- [x] 3. Implement the demo store
  - [x] 3.1 Implement `apps/web/src/demoStore.ts`
    - `import.meta.glob` with `eager: true`, `isVerdict` guard, `lookup(name)` with key `npm__<name>` as typed
    - Guard: ALLOW accepts 0 to 3 reasons, REVIEW and BLOCK need 1 to 3
    - _Requirements: 2.3, 2.6, 7.3, 7.4, 8.1, 9.1_
  - [x] 3.2 Write unit tests in `apps/web/test/demoStore.test.ts`
    - The 3 fixtures pass `isVerdict` and match the contents in requirements 1.2 to 1.5, 1.7
    - I8: ALLOW with 0 reasons accepted, BLOCK with 0 reasons rejected, 4 reasons rejected, missing field and unknown action rejected
    - `lookup("Demo-Ghost-Lib")` returns `unknown`
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.7, 2.3, 7.4_

- [x] 4. Implement the view model
  - [x] 4.1 Implement `apps/web/src/verdictView.ts`
    - Pure `verdictView(v)` with the action and diagnosis mapping tables
    - Copy headline, reasons and suggestion name unchanged, no organ names
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.11, 9.2_
  - [x] 4.2 Write unit tests in `apps/web/test/verdictView.test.ts`
    - Action and diagnosis mapping tables, ghost fixture gives `Did you mean demo-healthy-lib?`
    - _Requirements: 3.1, 3.2, 3.4, 9.2_
  - [x] 4.3 Write property test for non-ALLOW reasons
    - **Property 2: Non-ALLOW verdicts display at least one reason**
    - Tag: `Feature: s8-autopsy-page, Property 2: Non-ALLOW verdicts display at least one reason`, at least 100 runs
    - **Validates: Requirements 1.7, 3.3, 9.2**

- [x] 5. Implement rendering and wiring
  - [x] 5.1 Implement `apps/web/src/render.ts`
    - States `empty`, `loading`, `unknown`, `error`, `verdict`; form, three Example_Buttons, suggestion button, Retry button
    - Use `textContent` only, `role="status"` with `aria-live="polite"`, `role="alert"` for errors
    - No Ectoplasm class outside the `verdict` state
    - _Requirements: 2.1, 2.4, 3.1, 3.2, 3.3, 3.4, 3.10, 7.1, 7.2, 7.3, 7.4, 7.5_
  - [x] 5.2 Implement `apps/web/src/styles.css`
    - Palette tokens, Night text on every colored fill, system font stacks, no remote URL or `@import`, forced-colors border rule
    - _Requirements: 3.6, 3.9, 3.10, 3.12_
  - [x] 5.3 Implement `apps/web/src/main.ts`
    - Hold state and last name, wire submit, examples, suggestion and Retry through `lookup`, `verdictView` and `render`
    - Catch unexpected exceptions into the `error` state
    - _Requirements: 2.2, 2.3, 3.5, 7.4, 8.1, 9.4_
  - [x] 5.4 Write render and smoke tests
    - `apps/web/test/render.test.ts` starts with `// @vitest-environment happy-dom`
    - `empty`, `loading`, `unknown` and `error` output no "ALLOW", no "LIVING" and no `fill-ectoplasm`; `error` has a Retry button; the card shows action word and icon; clicking the suggestion loads the healthy verdict
    - `styles.css` and `index.html` contain no `http://`, `https://` or `@import`; `index.html` has `lang="en"`
    - _Requirements: 2.2, 3.1, 3.5, 3.10, 3.12, 7.4, 7.5_
  - [x] 5.5 Write property test for demo mode isolation
    - **Property 1: Demo mode never calls fetch**
    - `apps/web/test/demoMode.test.ts` starts with `// @vitest-environment happy-dom`; stub `globalThis.fetch`, submit `fc.string()` and `fc.unicodeString()` values, assert 0 calls
    - Tag: `Feature: s8-autopsy-page, Property 1: Demo mode never calls fetch`, at least 100 runs
    - **Validates: Requirements 8.1, 8.2**

- [x] 6. **END OF MILESTONE 1: checkpoint**
  - **Stop here.** Verify the verdict card shows for the 3 examples (healthy, ghost, possessed) and the ghost suggestion loads the healthy card
  - Ensure `pnpm lint` and `pnpm test` pass, ask the user if questions arise.
  - _Requirements: 11.1_

### MILESTONE 2: seam badges, normalize, fonts (sketch)

- [ ] 7. Milestone 2: add Seam_Badges, import `normalize` from `@phantom/core` for the lookup, self-host Inter, JetBrains Mono and Creepster in `apps/web`.
  - _Requirements: 2.5, 3.7, 3.8, 4.1, 4.2, 9.5, 11.2_

### MILESTONE 3: haunted house, timeline and text chronology

- [x] 8. Milestone 3: haunted house, timeline and text chronology
  - One task is one file or one function. Test sub-tasks are required, as in milestone 1
  - Do not touch the milestone 1, 2 and 4 files except where a sub-task says so
  - [x] 8.1 Update `demo/verdicts/npm__demo-possessed-lib.json`
    - `eye.install_script`: evidence `script` = `node scripts/postinstall.js` and `location` = `package.json:7`, source `demo/fixtures/eye/demo-possessed-lib/package.json`
    - `eye.network`: evidence `network access` = `scripts/postinstall.js:7`, source `demo/fixtures/eye/demo-possessed-lib/scripts/postinstall.js`
    - Add `clock.born_after_cutoff` (organ `clock`, strength `weak`): `training cutoff` = `2024-06` with the `source` of the `openai/gpt-oss-120b` row in `data/clock.json`, and `first published` = `2026-11-24T08:15:00.000Z` with source `demo/fixtures/registry/possessed.json`
    - Summary: `demo-possessed-lib was created on 2026-11-24, after the 2024-06 training cutoff of openai/gpt-oss-120b.`
    - _Requirements: 12.1, 12.2, 12.3, 12.7_
  - [x] 8.2 Add `demo/verdicts/npm__demo-snooper-lib.json`
    - BLOCK / POSSESSED, `contractVersion` `"1.0.0"`, `demo: true`, headline of at most 80 characters, 2 reasons, one `eye` seam
    - One `eye.secret_access` signal (strength `decisive`) with evidence `secret file access` = `index.js:5`, source `demo/fixtures/eye/demo-snooper-lib/index.js`
    - Add no Example_Button
    - _Requirements: 12.4, 12.5, 12.6_
  - [x] 8.3 Relax one assertion in `apps/web/test/demoStore.test.ts`
    - Only change: in the possessed test, replace "every `eye.*` Evidence value matches `\S+:\d+$`" with "each `eye.*` signal has at least one Evidence value that matches `\S+:\d+$`"
    - Needed because the real Eye output has a `script` value with no line number. This is the intent of requirement 1.5
    - _Requirements: 1.5, 12.7_
  - [x] 8.4 Write fixture tests in `apps/web/test/m3Fixtures.test.ts`
    - Possessed: exact labels, values, sources and clock signal organ and strength; snooper: BLOCK / POSSESSED with one `eye.secret_access` and the exact evidence
    - Both: pass `isVerdict` through `lookup`, `demo: true`, headline of at most 80 characters, 1 to 3 reasons
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.7_
  - [x] 8.5 Implement `apps/web/src/houseView.ts`
    - `ROOMS` table, `RoomId`, `RoomView`, `HouseView`, and `houseView(v)` returning `undefined` without `eye.*` ids
    - Merge evidence of signals with the same id, treat missing or non-array evidence as empty, ignore other ids
    - _Requirements: 5.1, 5.2, 5.3, 5.6, 5.9_
  - [x] 8.6 Implement `apps/web/src/timelineView.ts`
    - `timelineView(v)` reads only `clock.born_after_cutoff`, takes the first `training cutoff` and `first published` evidence, returns `undefined` if neither exists
    - _Requirements: 6.1, 6.2_
  - [x] 8.7 Implement `apps/web/src/chronology.ts`
    - `chronology(house, timeline)`: cutoff, first published, then evidence of lit rooms in `ROOMS` order; empty array when there is nothing
    - _Requirements: 6.3, 6.4, 6.5_
  - [x] 8.8 Implement `apps/web/src/autopsyView.ts`
    - `autopsyView(v)` combines `houseView`, `timelineView` and `chronology`; never throws
    - _Requirements: 5.3, 6.2, 6.5_
  - [x] 8.10 Rewrite `apps/web/src/houseSvg.ts` for the new house drawing
    - Remove `wrapText` and its code: evidence text now lives in the HTML legend, so the function is no longer used (this replaces the former task 8.9)
    - Add `roomNumbers(house)`: lit rooms get 1, 2, ... in `ROOMS` order, dark rooms get none
    - `buildHouseSvg` draws the house seen from above: a floor plan (bedroom, attic, study, entrance with the front door, cellar) with names, topics and furniture, in a moonlit garden (fence, path, graves, trees, pumpkins, mist). Lit rooms glow (halo + light gradient) with a numbered badge and a `room-order-<n>` class for the light-on animation. Redone by hand after two reviews: the first versions looked too small and too plain
    - Lit room: `room-lit`, shows its number; dark room: `room-dark`, shows "○". No "Nothing found" and no evidence text in the drawing
    - `document.createElementNS` and `textContent` only; no `style` attribute, no `<style>`, no animation
    - Root `role="img"`, `<title>`, `<desc>` with one sentence per room; a `<title>` in each room element
    - Classes only: `house`, `house-<color>`, `house-body`, `house-wall`, `house-roof`, `house-chimney`, `house-ground`, `room`, `room-<id>`, `room-lit`, `room-dark`, `room-box`, `room-mark`
    - _Requirements: 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.11, 5.12, 13.1, 13.2, 13.3, 13.5_
  - [x] 8.11 Implement `renderTimeline` in `apps/web/src/render.ts`
    - `<figure class="timeline">` with "model memory ▸ package birth", two ends with the words "training cutoff" and "first published", "unknown" for a missing date
    - _Requirements: 6.1, 6.6, 13.1, 13.3_
  - [x] 8.12 Implement `renderChronology` in `apps/web/src/render.ts`
    - `<section class="chronology">` with an `<h3>` and an `<ol>`; one `<li>` per entry as `<where>: <label> = <value>`; values set with `textContent`
    - _Requirements: 6.3, 6.4, 13.1_
  - [x] 8.13 Implement `renderAutopsy` and extend `PageState` in `apps/web/src/render.ts`
    - Add optional `autopsy?: AutopsyView` to the `verdict` state; place the house section, timeline and chronology after the card
    - House section: an `<h3>` and a `<div class="house-layout">` with the SVG from `buildHouseSvg` and the legend from `renderHouseLegend` (task 8.25); when there is no house, the 5.3 text instead
    - States other than `verdict` stay unchanged
    - _Requirements: 5.3, 5.4, 5.13, 6.2, 6.5, 13.1, 13.2_
  - [x] 8.25 Implement `renderHouseLegend` in `apps/web/src/render.ts`
    - Builds `<ol class="house-legend house-<color>">` with `createElement` and `textContent`; takes the numbers from `roomNumbers` (`houseSvg.ts`)
    - One `<li class="legend-item">` per lit room, in `ROOMS` order: `● <number> <Room> · <topic>`, then a `<ul class="legend-evidence">` with `label: value` for at most 3 items, then `+N more, see chronology`; `No evidence recorded` when the signal has no item
    - A last `<li class="legend-dark">` reading `○ Nothing found in: <rooms>`, omitted when no room is dark
    - Called by `renderAutopsy` (task 8.13)
    - _Requirements: 5.2, 5.6, 5.8, 5.9, 5.10, 13.1, 13.2_
  - [x] 8.14 Update `resolve` in `apps/web/src/main.ts`
    - Return `autopsy: autopsyView(result.verdict)` with the `verdict` state; nothing else changes
    - _Requirements: 5.1, 6.1, 9.2_
  - [x] 8.15 Fix button font in `apps/web/src/styles.css`
    - Add `font: inherit;` to the existing `button` rule
    - _Requirements: 13.6_
  - [x] 8.16 Rewrite the house, legend, timeline and chronology classes in `apps/web/src/styles.css`
    - House: `.house-wall`, `.house-roof`, `.house-chimney` with Mist fill and a very low `fill-opacity`; `.house-ground`; `.house { width: 280px; max-width: 100%; height: auto }`
    - Rooms: `.room-dark .room-box` Night fill with a thin Mist outline; `.house-<color> .room-lit .room-box` filled with the palette token and a thick outline; `.room-mark` centered, Night on lit rooms, Mist on dark ones
    - Legend: `.house-layout` flex with wrap so the legend goes below the house on a narrow screen; `.house-legend`, `.legend-item`, `.legend-mark`, `.legend-evidence`, `.legend-more`, `.legend-dark`; mono font and `overflow-wrap: anywhere` for values
    - Remove the old `.roof`, `.room-head` and `.room-line` rules; keep the timeline and chronology styles
    - Forced-colors rule that keeps the room outline; palette colors only; the only animations are the one-time `ph-light-on` and `ph-flicker` (finite iteration counts), disabled under `prefers-reduced-motion: reduce`
    - _Requirements: 5.8, 5.11, 5.13, 13.4, 13.5, 13.7_
  - [x] 8.17 Write the shared helper `apps/web/test/verdictArb.ts`
    - fast-check arbitrary for a contract-conforming `Verdict`: all `SignalId` values, 1 to 3 Evidence per signal, markup-like and long strings, duplicate ids allowed
    - _Requirements: 5.1, 6.4_
  - [x] 8.18 Write unit tests in `apps/web/test/houseView.test.ts`
    - One test per room (entrance, attic, bedroom, cellar, study); possessed lights entrance and attic; snooper lights only bedroom; healthy and ghost return `undefined`; duplicate ids merged; missing evidence array gives a lit room with no items
    - _Requirements: 5.1, 5.2, 5.3, 5.6, 12.4_
  - [x] 8.19 Write unit tests in `apps/web/test/houseSvg.test.ts`
    - Starts with `// @vitest-environment happy-dom`; SVG namespace, `role="img"`, `<title>`, `<desc>`, a `<title>` per room, five `.room` elements
    - Numbers: lit rooms show 1, 2, ... in `ROOMS` order (possessed: entrance 1, attic 2; snooper: bedroom 1); dark rooms show "○"; `roomNumbers` returns consecutive numbers for lit rooms only
    - The SVG has no "Nothing found" and no evidence text; no organ name; no `wrapText` export
    - _Requirements: 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.11, 5.12, 13.1_
  - [x] 8.20 Write property test for the lit rooms
    - **Property 3: Each eye signal lights exactly its room**
    - `apps/web/test/house.property.test.ts` with `// @vitest-environment happy-dom`; tag `Feature: s8-autopsy-page, Property 3: Each eye signal lights exactly its room`, at least 100 runs
    - Also assert the numbers written in the lit rooms are exactly 1 to k in `ROOMS` order, k being the number of lit rooms
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.6**
  - [x] 8.21 Write property test for the chronology
    - **Property 4: The chronology contains every evidence value shown**
    - `apps/web/test/chronology.test.ts` with `// @vitest-environment happy-dom`; tag `Feature: s8-autopsy-page, Property 4: The chronology contains every evidence value shown`, at least 100 runs
    - **Validates: Requirements 5.2, 5.10, 6.1, 6.3, 6.4**
  - [x] 8.22 Write page-level tests in `apps/web/test/autopsyRender.test.ts`
    - Healthy: no `svg`, no legend, the 5.3 text, no chronology. Possessed: house, legend with entries `● 1 Entrance · install script` and `● 2 Attic · network call` and a last line `○ Nothing found in: Bedroom, Cellar, Study`, timeline with `2024-06` and `2026-11-24T08:15:00.000Z`, chronology. Ghost: 5.3 text, no timeline. Snooper: only the bedroom lit, as number 1, with legend entry `● 1 Bedroom · secret file access`
    - Legend: the numbers match the SVG; a Verdict with 5 evidence items on one room shows 3, then `+2 more, see chronology`; with all five rooms lit there is no "Nothing found in" line
    - For the four fixtures and a Verdict with markup in its strings: no element with a `style` attribute, no `<style>` element, no element created from the strings
    - _Requirements: 5.2, 5.3, 5.6, 5.10, 5.13, 6.1, 6.2, 6.5, 12.6, 13.2, 13.3_
  - [x] 8.23 Write smoke tests in `apps/web/test/safeRendering.test.ts`
    - New source files contain no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `setAttribute("style"` or `.style.`; `houseSvg.ts` has no `<animate`
    - `styles.css`: `font: inherit` in the `button` rule, every class used by `houseSvg.ts` and by the legend code in `render.ts` is defined, no `infinite` animation, only the `ph-light-on` and `ph-flicker` keyframes, and a `prefers-reduced-motion: reduce` rule that sets `animation: none`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6_
  - [x] 8.24 **END OF MILESTONE 3: STOP**
    - Ensure `pnpm lint` and `pnpm test` pass
    - Check by hand: possessed shows entrance and attic lit and the timeline; typing `demo-snooper-lib` shows the bedroom lit; healthy shows the text and no house
    - **Stop here.** Do not start milestone 4. Ask the user if questions arise
    - _Requirements: 11.3_

### MILESTONE 4: online mode (sketch)

- [ ] 9. Milestone 4: add the async online path with `POST /api/check`, valid-Verdict check and error state, keeping the demo path fetch-free.
  - _Requirements: 10.1, 10.2, 10.3, 11.4_

## Notes

- Test sub-tasks in Milestone 1 are required, not optional, by team decision.
- Milestones 2 and 4 are sketches and get a sub-task breakdown when they start. Milestone 3 is detailed.
- Each task references specific requirements for traceability.
- Milestone 3 house redesign: tasks 8.10, 8.13 and 8.16 were reopened and rewritten, and 8.25 (legend) was added. Task 8.9 (`wrapText`) was removed and its number is not reused, so other task numbers stay stable. Task 8.25 sits after 8.13 in the list but runs before it (see the dependency graph).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["3.2", "4.1"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["4.3"] },
    { "id": 6, "tasks": ["5.1", "5.2"] },
    { "id": 7, "tasks": ["5.3"] },
    { "id": 8, "tasks": ["5.4", "5.5"] },
    { "id": 9, "tasks": ["6"] },
    { "id": 10, "tasks": ["7"] },
    { "id": 11, "tasks": ["8.1", "8.2", "8.5", "8.6", "8.15", "8.17"] },
    { "id": 12, "tasks": ["8.3", "8.4", "8.7", "8.10", "8.11", "8.16", "8.18"] },
    { "id": 13, "tasks": ["8.8", "8.12", "8.19", "8.20", "8.25"] },
    { "id": 14, "tasks": ["8.13", "8.21"] },
    { "id": 15, "tasks": ["8.14"] },
    { "id": 16, "tasks": ["8.22", "8.23"] },
    { "id": 17, "tasks": ["8.24"] },
    { "id": 18, "tasks": ["9"] }
  ]
}
```
