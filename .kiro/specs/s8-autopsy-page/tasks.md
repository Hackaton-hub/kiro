# Implementation Plan: s8-autopsy-page

## Overview

TypeScript, Vite, no framework, in `apps/web`. Milestone 1 (tasks 1 to 6) ends when the verdict card shows for the three examples and `pnpm lint` and `pnpm test` pass. Milestone 2 (task 7), milestone 3 (task 8) and milestone 4 (task 9) are detailed.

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

### MILESTONE 2: seam badges, normalize, self-hosted fonts

- [x] 7. Milestone 2: seam badges, `normalize` in the lookup, self-hosted fonts
  - One task is one file or one function. Test sub-tasks are required, as in milestone 1
  - Do not touch the milestone 1, 3 and 4 files except where a sub-task says so
  - [x] 7.1 Add the font packages to `apps/web/package.json`
    - Add `@fontsource/inter`, `@fontsource/jetbrains-mono` and `@fontsource/creepster` to `dependencies`
    - Run `pnpm install` and commit the updated `pnpm-lock.yaml` (CI uses `--frozen-lockfile`)
    - _Requirements: 3.7, 3.8_
  - [x] 7.2 Add the `./normalize` subpath export to `packages/core/package.json`
    - `"exports": { ".": "./src/index.ts", "./normalize": "./src/normalize.ts" }`; change nothing else in `packages/core`
    - Why: the `@phantom/core` entry point also re-exports the providers and the seance, which import `node:fs`, `node:path` and `node:zlib`. Vite cannot bundle them for the browser (`"readFile" is not exported by "__vite-browser-external"`), so `vite build` fails. `normalize.ts` has only a type import, so the subpath bundles to about 1 KB
    - _Requirements: 9.5, 9.6_
  - [x] 7.3 Create `apps/web/vite.config.ts` with `build.assetsInlineLimit: 0`
    - `import { defineConfig } from "vite"; export default defineConfig({ build: { assetsInlineLimit: 0 } });`
    - Why: Vite inlines assets under 4 KiB as `data:` URLs, and some font subset files are that small. CSP `font-src 'self'` blocks `data:` fonts. With 0, every font is a file in `dist/assets`
    - _Requirements: 3.8_
  - [x] 7.4 Implement `apps/web/src/seamBadges.ts`
    - `ORGAN_NAMES` table (registry → Registry, osv → OSV, name → Name, grimoire → Grimoire, ledger → Ledger, clock → Clock, medium → Medium, eye → Eye), `SeamBadgeView`, and pure `seamBadges(v)`
    - `text` is `<Organ> · <world 1> × <world 2>`; one entry per `Seam` in Verdict order; empty or non-array `seams` gives `[]`; a seam with an unknown organ or malformed `worlds` is skipped; never throws
    - _Requirements: 4.1, 4.2, 4.3, 4.4_
  - [x] 7.5 Update `lookup` in `apps/web/src/demoStore.ts`
    - Import `normalize` from `@phantom/core/normalize` (never from the `@phantom/core` entry point, see 7.2); compute `normalize("npm", name)`; return `{ kind: "unknown" }` when the result is empty; otherwise look up `npm__<normalized>`
    - Define no normalization function in `apps/web`; update the comment above `lookup`, which still says "exactly as typed"
    - _Requirements: 2.5, 2.6, 2.7, 9.5_
  - [x] 7.6 Import the fonts in `apps/web/src/main.ts`
    - Add `@fontsource/inter/400.css`, `@fontsource/inter/700.css`, `@fontsource/jetbrains-mono/400.css` and `@fontsource/creepster/400.css` before `./styles.css`
    - _Requirements: 3.7, 3.8_
  - [x] 7.7 Implement `renderSeamBadges` in `apps/web/src/render.ts`
    - Returns `undefined` for an empty list; otherwise `<ul class="seam-badges">` with one `<li class="seam-badge">` per badge, text set with `textContent`; no `style` attribute
    - _Requirements: 4.1, 4.2, 4.4, 4.6, 4.7_
  - [x] 7.8 Place the badges in the `verdict` case of `apps/web/src/render.ts`
    - Add optional `seams?: SeamBadgeView[]` to the `verdict` variant of `PageState`
    - Build the wrapper when there are badges or an autopsy, in this order: card, badges, autopsy nodes; with neither, return the card alone as before
    - States other than `verdict` stay unchanged
    - _Requirements: 4.1, 4.3_
  - [x] 7.9 Add the font stacks and the title font in `apps/web/src/styles.css`
    - `--font-text: "Inter", system-ui, sans-serif`, `--font-mono: "JetBrains Mono", ui-monospace, monospace`, new `--font-title: "Creepster", system-ui, sans-serif`
    - `h1` uses `--font-title` with `font-size: 2.5rem` (at least 32px); no other rule uses `--font-title`
    - No `@import` and no remote URL
    - _Requirements: 3.7, 3.8, 3.13_
  - [x] 7.10 Add the seam badge classes in `apps/web/src/styles.css`
    - `.seam-badges` (flex, wrap, gap, no list marker) and `.seam-badge` (no fill, `1px dashed` Mist border at reduced opacity, Mist text, `overflow-wrap: anywhere`)
    - Add `.seam-badge` to the existing `forced-colors` rule so the border stays
    - _Requirements: 4.5, 4.7, 4.8_
  - [x] 7.11 Update `resolve` in `apps/web/src/main.ts`
    - Return `seams: seamBadges(result.verdict)` with the `verdict` state; nothing else changes
    - _Requirements: 4.1, 9.2_
  - [x] 7.12 Update `apps/web/test/demoStore.test.ts`
    - Replace the test "uses the name exactly as typed" (it expects `Demo-Ghost-Lib` to be unknown): `lookup("Demo-Ghost-Lib")` now returns `found` with the ghost verdict
    - Add: `"  demo-ghost-lib  "` and `"DEMO-HEALTHY-LIB"` are `found`; `""` and `"   "` are `unknown`; `"constructor"` stays `unknown`
    - Import `normalize` from `@phantom/core/normalize` only to compute expected keys
    - _Requirements: 2.5, 2.6, 2.7_
  - [x] 7.13 Update the oracle in `apps/web/test/demoMode.test.ts`
    - The "unknown unless it equals a demo name" check compares `normalize("npm", value)` (imported from `@phantom/core/normalize`) to the demo names, and adds `demo-snooper-lib` to the list
    - Property 1 itself is unchanged: zero `fetch` calls, at least 100 runs
    - _Requirements: 2.5, 8.1, 8.2_
  - [x] 7.14 Write tests in `apps/web/test/seamBadges.test.ts`
    - Starts with `// @vitest-environment happy-dom`
    - One badge per seam in order: possessed gives `Eye · static code analysis × package install scripts`; ghost gives two badges, `Registry · ...` and `Name · ...`; all eight organs map to their display names
    - Empty `seams`: `renderSeamBadges` returns `undefined` and the rendered page has no `.seam-badges` element
    - Markup in `worlds` stays text: no `<img>` and no `[style]` element in the root
    - Organ names only in badges: for the four fixtures, remove every `.seam-badge` and assert the remaining `textContent` has none of the eight display names (case-sensitive, word boundaries)
    - Unknown organ or malformed `worlds` is skipped and does not throw
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.7_
  - [x] 7.15 Write the bundle safety smoke test in `apps/web/test/bundleSafety.test.ts`
    - Fonts: `index.html`, `styles.css` and `main.ts` contain neither `fonts.googleapis.com` nor `fonts.gstatic.com`; `main.ts` imports the four font CSS files; `styles.css` has no `@import` and no `http://` or `https://` URL; `vite.config.ts` sets `assetsInlineLimit: 0`
    - Core imports: no file in `apps/web/src` has a value import from the `@phantom/core` entry point (only `import type` from it, or a value import from `@phantom/core/normalize`)
    - `packages/core/src/normalize.ts` has no value import (only `import type`), so the subpath stays free of Node modules
    - _Requirements: 3.7, 3.8, 9.5, 9.6_
  - [x] 7.16 **END OF MILESTONE 2: STOP**
    - Ensure `pnpm lint` and `pnpm test` pass
    - Run `pnpm --filter @phantom/web build`: it must succeed with no "externalized for browser compatibility" warning; `dist/assets` contains the woff2 files and no CSS file contains `data:font` (CSP `font-src 'self'`)
    - Check by hand: possessed shows one `Eye · ...` badge under the card, ghost shows two, healthy shows one; typing `  Demo-Ghost-Lib ` shows the ghost verdict; the title uses Creepster, the rest Inter, package names JetBrains Mono; the network tab shows no request to another site
    - **Stop here.** Do not start milestone 4. Ask the user if questions arise
    - _Requirements: 11.2_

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

### MILESTONE 4: online mode and check endpoint

- [x] 9. Milestone 4: check endpoint (`api/check.ts`) and online mode in the page
  - One task is one file or one function. Test sub-tasks are required, as in milestone 1
  - Do not touch the milestone 1, 2 and 3 files except where a sub-task says so
  - Task 9.1 is a spike and comes before everything else. Its sub-tasks are numbered 9.1.1 to 9.1.4
  - Hard rule: no file in `api/` makes a value import from `@phantom/core` or `@phantom/core/normalize` (only `import type`), except `api/_lib/engine/entry.ts`. Vercel does not compile that package and the function crashes at startup
  - [x] 9.1 Spike: prove that Vercel runs `check()` from `@phantom/core`
    - [x] 9.1.1 Add `@phantom/core` to the root `package.json`
      - Add `"@phantom/core": "workspace:*"` to `dependencies`; run `pnpm install` and commit the updated `pnpm-lock.yaml` (CI uses `--frozen-lockfile`)
      - Why: `api/` is at the repository root, so it resolves `@phantom/core` from the root package
      - _Requirements: 14.1, 14.2_
    - [x] 9.1.2 Create a minimal `api/check.ts`
      - Spike version only: accepts POST, reads `ecosystem` and `name` from the JSON body, builds the ref with `normalize` from `@phantom/core/normalize` (`source` `"web"`), calls `check` from `@phantom/core` with `now` = `new Date()`, `offline` false, `timeoutMs` 4000 and no `fixturesDir`, and sends the Verdict as JSON
      - Local interfaces for the request and response, no `@vercel/node`. No logging. This file is replaced in task 9.4 and must not be merged as it is
      - _Requirements: 14.1, 14.6, 14.7, 14.8_
    - [x] 9.1.3 Add the `functions` entry to `vercel.json`
      - `"functions": { "api/check.ts": { "includeFiles": "{data,grimoire}/**", "maxDuration": 20 } }`; keep the existing `headers` untouched
      - _Requirements: 14.14_
    - [x] 9.1.4 **STOP: verify on the Vercel preview deployment of the PR that `POST /api/check` returns a Verdict for `demo-healthy-lib` (npm)**
      - Push the branch and wait for the preview. Send `POST /api/check` with `{"ecosystem":"npm","name":"demo-healthy-lib"}` and `Content-Type: application/json`
      - Pass when the response is status 200 with a well-formed Verdict (`action`, `diagnosis`, `headline`, `reasons`, `signals`, `seams`). The real registry has no `demo-healthy-lib`, so a GHOST verdict is the expected result
      - Also check that the Clock and Grimoire data were found (no crash, no `net.unreachable` caused by a missing file) and that an invalid JSON body does not return a stack trace
      - If Vercel does not compile `@phantom/core`, stop and decide a plan B with the user. Do not start 9.2
      - **Stop here.** Ask the user if questions arise
      - _Requirements: 14.8, 14.14_
    - **Outcome (spike 9.1)**
      - Finding (spike 1): on Vercel, `POST /api/check` crashed at startup with `ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/node_modules/@phantom/core/src/index.ts' imported from /var/task/api/check.js`. Vercel compiles `api/*.ts` but not the TypeScript of `@phantom/core` (a monorepo package in `node_modules`). Node alone fails locally too: the `./types.js` imports point at `.ts` files
      - Verified solution (spike 2, done by hand, already on the branch):
        - `api/_lib/engine/entry.ts` re-exports `check` from `@phantom/core` and `normalize` from `@phantom/core/normalize`
        - `scripts/build-engine.mjs` bundles the engine with esbuild (root devDependency `0.21.5`) into `api/_lib/engine/dist/engine.mjs`, git-ignored through `dist/`. The file is 4 folders below the root, like `packages/core/src/seance/grimoireFile.ts`, so the `import.meta.url` path `../../../../grimoire/grimoire.json` stays correct
        - `vercel.json`: `installCommand` `pnpm install --frozen-lockfile && node scripts/build-engine.mjs` (before any build) and `includeFiles` `{data,grimoire,api/_lib/engine/dist}/**`. This replaces the `includeFiles` of task 9.1.3
        - `api/check.ts` loads the bundle with a dynamic import whose path is in a constant (`ENGINE_PATH`), with `import type` only for types
      - Result on the Vercel preview: `demo-healthy-lib` gave 200 BLOCK GHOST (940 ms cold), `left-pad` gave 200 ALLOW LIVING (306 ms), `GET` gave 405, an invalid body gave 400 with no stack trace
      - Evidence: `docs/preuves/2026-11-30-ange-s8-m4-spike1-startup-error.png` and `docs/preuves/2026-11-30-ange-s8-m4-spike.png`
      - Consequence: no file in `api/` makes a value import from `@phantom/core` or `@phantom/core/normalize` (only `import type`), except `api/_lib/engine/entry.ts`. `handleCheck` therefore receives `deps = { check, normalize }` (tasks 9.3, 9.4)
  - [x] 9.2 Implement `parseCheckBody` in `api/_lib/handleCheck.ts`
    - Export `MAX_NAME_LENGTH` (214) and the pure `parseCheckBody(body)`: returns `{ ecosystem, name }` for an object with `ecosystem` `"npm"` or `"pypi"` and a string `name` of 1 to 214 characters, otherwise `undefined`; never throws
    - _Requirements: 14.4_
  - [x] 9.3 Implement `handleCheck` in `api/_lib/handleCheck.ts`
    - Export `CheckDeps` (`{ check, normalize }`), `HandlerResult` and `handleCheck(method, body, deps)`. `deps` is required, with no default value, and the file has `import type` only from `@phantom/core`. Five ordered steps of the design: 405, 400, 400 when `deps.normalize` returns an empty name, 500 on a `check` failure without reading the caught value, 200 with the Verdict unchanged
    - Fixed messages `Method not allowed`, `Invalid request`, `Check failed`. Ref and context exactly as in the design (no `fixturesDir`). No logging
    - _Requirements: 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.11, 14.12, 14.13_
  - [x] 9.4 Replace `api/check.ts` with the thin adapter
    - Local `Req` and `Res` interfaces; `import type` only for core types. Load the engine bundle once with `import(ENGINE_PATH)` (path in a constant, result cached in a module variable, a failed load not cached). If the load fails, answer 500 `Check failed` with the three headers and no detail
    - Read `req.body` inside a `try` (a throw means body `undefined`); call `handleCheck(req.method, body, { check, normalize })` with the two functions from the bundle; set `Content-Type: application/json`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` (and `Allow: POST` on 405); send `JSON.stringify(result.body)`
    - No `console` call, no logging of the request or of errors
    - _Requirements: 14.1, 14.10, 14.11_
  - [x] 9.5 Add `api/**/*.test.ts` to `include` in `vitest.config.ts`
    - Keep the two existing patterns
    - _Requirements: 14.2_
  - [x] 9.6 Add `"api"` to `include` in `tsconfig.json`
    - So `pnpm lint` type-checks `api/`
    - _Requirements: 14.1_
  - [x] 9.7 Write unit tests in `api/_lib/handleCheck.test.ts`
    - 405 for `GET`, `PUT` and `undefined`; 400 for each invalid field, one test each, including a name of 214 characters (accepted) and 215 characters (400) and a name of spaces (400, `check` not called); the 400 body does not repeat the input
    - `deps` is `{ check, normalize }`: `normalize` is imported from `@phantom/core/normalize` (allowed in tests, which run under Node) and `check` is a stub
    - Success: `check` is called once with the normalized ref and a context with `offline` false, `timeoutMs` 4000, a `Date` for `now` and no `fixturesDir`; the response is 200 with the same Verdict object; a `pypi` body is normalized with the pypi rules
    - `check` throws an `Error` with message and stack, rejects, or throws a non-Error: 500 `Check failed`, and the body has neither the message nor a stack
    - _Requirements: 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9_
  - [x] 9.8 Write property test for the handler
    - **Property 5: The handler never invents an ALLOW**
    - `api/_lib/handleCheck.property.test.ts`; tag `Feature: s8-autopsy-page, Property 5: The handler never invents an ALLOW`, at least 100 runs; arbitrary methods and bodies, with `normalize` from `@phantom/core/normalize` and a stub `check` that returns a non-ALLOW Verdict, an ALLOW Verdict, or throws
    - **Validates: Requirements 14.9, 14.12**
  - [x] 9.9 Write smoke tests in `api/_lib/apiSafety.test.ts`
    - `api/check.ts` and `api/_lib/handleCheck.ts` have no `console.` call, no `process.env` read and no import of `node:fs`, `node:child_process` or `node:http`; `api/check.ts` sets the three headers
    - No file in `api/` makes a value import from `@phantom/core` or `@phantom/core/normalize` (only `import type`), except `api/_lib/engine/entry.ts`, the only source of the bundle
    - `vercel.json` has `installCommand` `pnpm install --frozen-lockfile && node scripts/build-engine.mjs`, the `functions` entry (`includeFiles` `{data,grimoire,api/_lib/engine/dist}/**`, `maxDuration` 20) and still has its `Content-Security-Policy` header
    - `scripts/build-engine.mjs` writes to `api/_lib/engine/dist/engine.mjs`
    - _Requirements: 14.2, 14.10, 14.11, 14.13, 14.14, 14.15_
  - [x] 9.10 Implement `isOnlineMode` and `ONLINE_TIMEOUT_MS` in `apps/web/src/onlineClient.ts`
    - `ONLINE_TIMEOUT_MS = 15000`; `isOnlineMode(flag: unknown)` is true only for the string `"1"`
    - _Requirements: 10.6, 10.10, 10.12_
  - [x] 9.11 Implement `fetchVerdict` in `apps/web/src/onlineClient.ts`
    - `POST /api/check` (fixed relative URL, `Content-Type: application/json`, body `{ ecosystem: "npm", name }`, the given `AbortSignal`); throws on a rejected `fetch`, a status other than 200, a body that is not JSON, or a body that fails `isVerdict` from `demoStore.ts`; returns the Verdict otherwise
    - Only `import type { Verdict }` from `@phantom/core`; no new guard
    - _Requirements: 10.1, 10.2, 10.3, 10.4_
  - [x] 9.12 Add the online path to `apps/web/src/main.ts`
    - Read `ONLINE = isOnlineMode(import.meta.env.VITE_PHANTOM_ONLINE)` once at load; keep `last = { name, source }` and the current `AbortController`
    - Extract the shared `verdictView` + `autopsyView` + `seamBadges` call so demo and online use the same state builder
    - Online submit: abort the previous request, show `loading`, start a 15 s abort timer, call `fetchVerdict`, show the verdict or the `error` state, clear the timer in `finally`, ignore a stale response
    - `onSubmit` goes online only when `ONLINE`; `onExample` is always demo; `onSuggestion` and `onRetry` reuse `last.source`; the demo path stays synchronous and calls no `fetch`
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
  - [x] 9.13 Document the flag in `.env.example`
    - Add `VITE_PHANTOM_ONLINE=0` with a comment: `1` enables the online path of the page at build time; set it to `1` in the Vercel preview environment only
    - _Requirements: 10.10, 10.12_
  - [x] 9.14 Write unit tests in `apps/web/test/onlineClient.test.ts`
    - `isOnlineMode` true for `"1"`, false for `undefined`, `""`, `"0"`, `"true"`, `1`, `" 1"`
    - `fetchVerdict` sends one `POST` with the exact URL, header and body, and returns the Verdict for a valid 200; throws for a rejected `fetch`, statuses 400, 500 and 204, invalid JSON, `{}`, an unknown `action`, and `signals` not an array
    - _Requirements: 10.1, 10.3, 10.4_
  - [x] 9.15 Write page tests in `apps/web/test/onlineMode.test.ts`
    - Starts with `// @vitest-environment happy-dom`; set the flag with `vi.stubEnv`, `vi.resetModules()` and a fresh import of `../src/main`; no real network
    - Online: a submit makes exactly one same-origin `POST /api/check` with the JSON body and an `AbortSignal`; `Summoning…` while pending; a valid POSSESSED response renders card, badge and house; a valid ALLOW response renders the ALLOW card
    - Errors (each shows `error`, a Retry button, no ALLOW and no `fill-ectoplasm`; Retry sends a second `fetch`): `fetch` rejects, status 500, status 400, status 200 with an invalid body
    - Timeout with fake timers: 15 s gives `error`. Stale response: submit A, submit B, resolve A late, the page shows B
    - Examples make zero `fetch` calls in the online build; the suggestion on an online verdict makes one request and on a demo verdict makes none
    - Demo isolation: with the flag unset, `"0"` and `"true"`, a typed name makes zero `fetch` calls. Do not edit `demoMode.test.ts`
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
  - [x] 9.16 Write property test for the page
    - **Property 6: The page shows ALLOW only for a valid ALLOW Verdict**
    - `apps/web/test/onlineMode.property.test.ts` with `// @vitest-environment happy-dom`; tag `Feature: s8-autopsy-page, Property 6: The page shows ALLOW only for a valid ALLOW Verdict`, at least 100 runs
    - Arbitrary status and body (`fc.jsonValue()`, valid Verdicts from `verdictArb.ts`, Verdicts with one field broken), plus rejected `fetch` and non-JSON bodies; the oracle reads the ALLOW action word element of the card, not the whole text
    - **Validates: Requirements 10.3, 10.11**
  - [x] 9.18 Write the bundle test in `api/_lib/engine/engine.test.ts`
    - Run `scripts/build-engine.mjs` (with `child_process`, a generous timeout), then run the built `api/_lib/engine/dist/engine.mjs` in a separate `node` process: no `tsx`, no Vitest, no TypeScript loader
    - In that process, `check` in demo offline mode (`offline: true`, `fixturesDir` = `demo/fixtures`) on `demo-ghost-lib`, with the ref built by the bundle's `normalize`, returns `action` BLOCK and `diagnosis` GHOST
    - In that process, `new URL("../../../../grimoire/grimoire.json", <bundle URL>)` resolves to `grimoire/grimoire.json` at the repository root, and the file exists
    - No network call: the context is offline and the test stubs nothing it needs to reach the web
    - _Requirements: 14.7, 14.15, 14.16_
  - [x] 9.17 **END OF MILESTONE 4: STOP**
    - Ensure `pnpm lint` and `pnpm test` pass
    - Run `pnpm --filter @phantom/web build` once without the flag and once with `VITE_PHANTOM_ONLINE=1`: both succeed, with no "externalized for browser compatibility" warning
    - On the Vercel preview with `VITE_PHANTOM_ONLINE=1`: typing a real package (for example `left-pad`) shows a verdict; typing a name that does not exist shows GHOST; the examples still work; the network tab shows one `POST /api/check` per typed submit and none for the examples; a `GET /api/check` returns 405 and the body has no stack trace
    - On the production build without the flag: the network tab shows no request when typing
    - **Stop here.** Ask the user if questions arise
    - _Requirements: 11.4_

## Notes

- Test sub-tasks in Milestone 1 are required, not optional, by team decision.
- Milestones 2, 3 and 4 are detailed. In milestone 4, task 9.1 is a spike with its own sub-tasks 9.1.1 to 9.1.4. It is done: the Vercel preview was checked and the outcome is recorded under 9.1. The spike `api/check.ts` is replaced in 9.4 and must not be merged as it is. Task 9.18 sits before the checkpoint 9.17 in the list and in the graph; its number is out of order on purpose, so other task numbers stay stable.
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
    { "id": 10, "tasks": ["7.1", "7.2", "7.3", "7.4", "7.9", "7.10"] },
    { "id": 11, "tasks": ["7.5", "7.6", "7.7", "7.15"] },
    { "id": 12, "tasks": ["7.8", "7.12", "7.13"] },
    { "id": 13, "tasks": ["7.11"] },
    { "id": 14, "tasks": ["7.14"] },
    { "id": 15, "tasks": ["7.16"] },
    { "id": 16, "tasks": ["8.1", "8.2", "8.5", "8.6", "8.15", "8.17"] },
    { "id": 17, "tasks": ["8.3", "8.4", "8.7", "8.10", "8.11", "8.16", "8.18"] },
    { "id": 18, "tasks": ["8.8", "8.12", "8.19", "8.20", "8.25"] },
    { "id": 19, "tasks": ["8.13", "8.21"] },
    { "id": 20, "tasks": ["8.14"] },
    { "id": 21, "tasks": ["8.22", "8.23"] },
    { "id": 22, "tasks": ["8.24"] },
    { "id": 23, "tasks": ["9.1.1"] },
    { "id": 24, "tasks": ["9.1.2", "9.1.3"] },
    { "id": 25, "tasks": ["9.1.4"] },
    { "id": 26, "tasks": ["9.2", "9.5", "9.6", "9.10", "9.13"] },
    { "id": 27, "tasks": ["9.3", "9.11", "9.18"] },
    { "id": 28, "tasks": ["9.4", "9.7", "9.8", "9.12"] },
    { "id": 29, "tasks": ["9.9", "9.14", "9.15"] },
    { "id": 30, "tasks": ["9.16"] },
    { "id": 31, "tasks": ["9.17"] }
  ]
}
```
