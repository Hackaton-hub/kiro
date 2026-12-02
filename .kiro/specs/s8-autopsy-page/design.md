# Design Document

## Overview

The autopsy page is a static Vite + TypeScript page in `apps/web`, with no framework. It only displays a `Verdict` that was produced elsewhere. It never recomputes a verdict and never calls a provider (Requirement 9).

Milestone 1 delivers the verdict card for three demo packages. Verdicts are bundled at build time, so the page makes no network call at runtime (Requirement 8).

Milestone 3 adds the haunted house, the timeline and the text chronology under the card. It is described in "Milestone 3 Design".

Design decisions:

- **Types only from core.** `apps/web` depends on `@phantom/core` (`workspace:*`) and uses `import type` exclusively. There is no runtime import from `@phantom/core` in milestone 1, because `normalize` does not exist yet (Requirement 2.5, 2.6, 9.1).
- **Bundled verdicts.** `import.meta.glob` with `eager: true` loads `demo/verdicts/*.json`. No `fetch` is used.
- **Pure view model.** `verdictView(verdict)` prepares everything the card shows. It has no DOM dependency, so it can be tested directly. `render.ts` only turns a view model into DOM.
- **Typed name is used as is.** In milestone 1 the lookup key is `npm__<name>` with the name exactly as typed. `apps/web` defines no normalization function (Requirement 2.3, 2.6).

### File layout

```
apps/web/
├── index.html            lang="en", mounts #app
├── package.json          adds @phantom/core (workspace:*), vitest, fast-check
├── src/
│   ├── vite-env.d.ts     /// <reference types="vite/client" />
│   ├── main.ts           wiring: events, state, calls store -> view -> render
│   ├── demoStore.ts      glob import, type guard, lookup by key
│   ├── verdictView.ts    pure: Verdict -> VerdictView
│   ├── render.ts         DOM rendering of states and the card
│   └── styles.css        palette tokens, system fonts
└── test/
    ├── verdictView.test.ts   unit tests + property 2
    ├── demoStore.test.ts     unit tests for the 3 fixtures and the type guard
    └── demoMode.test.ts      property 1 (fetch never called)
```

`vite-env.d.ts` is needed because `tsconfig.base.json` loads only the node and pnpm types, and `pnpm lint` (tsc at the repository root) must pass with `import.meta.glob`.

## Architecture

```mermaid
flowchart LR
  A[Typed name] --> L
  B[Example button] --> L
  C[Suggestion click] --> L
  L[demoStore.lookup key] -->|found + valid| V[verdictView]
  L -->|no file| U[state: unknown]
  L -->|invalid data| E[state: error]
  V --> R[render]
  U --> R
  E --> R
```

Flow: the three inputs produce a package name. `main.ts` builds the key `npm__<name>` and calls `demoStore.lookup`. A valid verdict goes through `verdictView`, then `render`. A missing key gives the `unknown` state. Data that fails the type guard gives the `error` state.

## Components and Interfaces

### demoStore.ts

```ts
import type { Verdict } from "@phantom/core";

const files = import.meta.glob("../../../demo/verdicts/*.json", {
  eager: true,
  import: "default",
}) as Record<string, unknown>;

export type LookupResult =
  | { kind: "found"; verdict: Verdict }
  | { kind: "unknown" }
  | { kind: "invalid" };

export function isVerdict(x: unknown): x is Verdict;
export function lookup(name: string): LookupResult; // key = `npm__${name}`, unchanged
```

- The map is indexed by the file name stem (`npm__demo-ghost-lib`). The glob path prefix and `.json` suffix are stripped.
- `lookup` does an exact key match. Any name other than the three demo names returns `unknown`. No trimming, no lowercasing.
- `isVerdict` is a small structural guard. It does not redefine `Verdict`. It checks at the boundary: `contractVersion` is a string, `action` is one of ALLOW/REVIEW/BLOCK, `diagnosis` is one of the five codes, `reasons` is an array of 0 to 3 strings when `action` is ALLOW and an array of 1 to 3 strings when `action` is REVIEW or BLOCK (contract invariant I8; the current Judge returns `reasons: []` for ALLOW), `headline` is a string, `signals` and `seams` are arrays, `package.name` is a string. If a file exists but fails the guard, `lookup` returns `invalid`.

### verdictView.ts

```ts
import type { Verdict, Action, Diagnosis } from "@phantom/core";

export type ColorToken = "ectoplasm" | "candle" | "blood" | "pumpkin";

export interface VerdictView {
  packageName: string;       // verdict.package.name
  ecosystem: string;         // verdict.package.ecosystem
  actionWord: Action;        // "ALLOW" | "REVIEW" | "BLOCK"
  icon: "✓" | "⚠" | "✗";
  actionColor: ColorToken;   // fill color of the action badge and headline
  diagnosisTag: Diagnosis;   // shown as a tag
  diagnosisColor: ColorToken;
  headline: string;          // verbatim
  reasons: string[];         // verbatim, same order
  suggestionText?: string;   // `Did you mean ${name}?`
  suggestionName?: string;   // used by the click handler
}

export function verdictView(v: Verdict): VerdictView;
```

Mapping tables (constants in `verdictView.ts`):

| Action | Icon | Color token |
|---|---|---|
| ALLOW | ✓ | ectoplasm |
| REVIEW | ⚠ | candle |
| BLOCK | ✗ | blood |

| Diagnosis | Color token |
|---|---|
| LIVING | ectoplasm |
| GHOST | blood |
| POSSESSED | pumpkin |
| CURSED | blood |
| FOG | candle |

Rules:

- `headline`, `reasons` and the suggestion name are copied from the verdict without change (Requirement 9.2).
- `suggestionText` is only set when `v.suggestion` exists.
- The view model never contains organ names, because it does not read `signals` or `seams` in milestone 1 (Requirement 3.11).
- Text on any colored fill is Night. The CSS enforces this (see Theme).

### render.ts

```ts
export type PageState =
  | { kind: "empty" }
  | { kind: "loading" }
  | { kind: "unknown"; name: string }
  | { kind: "error"; message: string }
  | { kind: "verdict"; view: VerdictView };

export function render(root: HTMLElement, state: PageState, handlers: Handlers): void;

export interface Handlers {
  onSubmit(name: string): void;
  onExample(name: string): void;
  onSuggestion(name: string): void;
  onRetry(): void;
}
```

- `render` is the only module that touches the DOM. It rebuilds the content of `#app` from the state.
- Fixed content: a "Summon a package" form (label, text input, submit button) and three example buttons (`demo-healthy-lib`, `demo-ghost-lib`, `demo-possessed-lib`). Both are always shown, so the `unknown` state also offers the examples (Requirement 7.3).
- State outputs:
  - `empty`: text inviting the visitor to pick an example.
  - `loading`: "Summoning…" message.
  - `unknown`: "No demo autopsy for this package".
  - `error`: message and a Retry button.
  - `verdict`: the card with action word + icon, headline, diagnosis tag, reasons list, and the suggestion as a `<button>`.
- Text is set with `textContent`, never `innerHTML`, so verdict strings cannot inject markup.

### main.ts

- Holds the current `PageState` and the last submitted name (for Retry).
- `submit(name)`: set `loading`, call `lookup(name)`, map the result to `verdict`, `unknown` or `error`, then render. In milestone 1 the lookup is synchronous, so `loading` is shown only for the state transition. It is kept so the same code path works in online mode (milestone 4).
- Example buttons and suggestion clicks call `submit` with the given name.

## Data Models

The page defines no domain type. It uses `Verdict`, `Action`, `Diagnosis` from `@phantom/core` (type-only). Its own types are `VerdictView`, `PageState`, `LookupResult` and `Handlers`, all view-level.

Demo verdict files (Requirement 1), one JSON object each, conforming to `Verdict` with `contractVersion` `"1.0.0"` and `demo: true`:

| File | Action / diagnosis | Signals | Other |
|---|---|---|---|
| `npm__demo-healthy-lib.json` | ALLOW / LIVING | none required | 0 to 3 reasons (I8) |
| `npm__demo-ghost-lib.json` | BLOCK / GHOST | `registry.not_found` | suggestion `demo-healthy-lib` |
| `npm__demo-possessed-lib.json` | BLOCK / POSSESSED | `eye.install_script`, `eye.network` | each Evidence names file and line, for example `scripts/postinstall.js:3` |

Every non-ALLOW file has 1 to 3 reasons. The ALLOW file may have 0 to 3 (I8). Every file has a headline of at most 80 characters. Every signal has at least one `Evidence` item.

Note: under I8 the healthy fixture may carry 0 reasons. Requirement 1.7 says 1 to 3 reasons. This is a known difference, to be reconciled in requirements.md.

## Theme and Styling

- `styles.css` defines tokens as CSS custom properties: `--night #1A1024`, `--mist #EEE8F4`, `--pumpkin #E8772E`, `--ectoplasm #6EE7A8`, `--candle #F2C14E`, `--blood #FF5C6C`.
- Page background is Night, body text is Mist.
- Any element with a colored fill (action badge, diagnosis tag, buttons) uses Night as text color (Requirement 3.6). Color is applied by a class derived from the token name, for example `.fill-blood`.
- Fonts in milestone 1: system fallback stacks only. Text uses `system-ui, sans-serif`. Package names, versions and commands use `ui-monospace, monospace`. No `@font-face` and no remote URL anywhere (Requirement 3.12). Inter, JetBrains Mono and Creepster self-hosted files arrive in milestone 2 (Requirement 3.7, 3.8).
- Color is never the only signal. The action badge always contains icon and word, for example `✗ BLOCK`. With `NO_COLOR` or forced-colors modes the card stays readable because of the word and icon (Requirement 3.10). Add a `@media (forced-colors: active)` rule that keeps borders on badges.
- Contrast pairs used (from the design-theme steering): Mist on Night 15.3, Night on Ectoplasm, Candle, Pumpkin and Blood all above 4.5:1 (Requirement 3.9).

## Accessibility

- A single `<main>` with an `<h1>`. The form uses a `<label for>` on the input.
- The state region has `aria-live="polite"` and `role="status"`. The `error` state uses `role="alert"`.
- Example buttons, submit, suggestion and retry are native `<button>` elements, so Enter and Space work with no extra code (Requirement 2.4).
- After rendering a verdict, focus stays where the user acted. The live region announces the result.
- `lang="en"` on `<html>` in `index.html`.

## Error Handling

| Situation | State | Notes |
|---|---|---|
| Nothing summoned yet | `empty` | No verdict, so no ALLOW (Requirement 7.5) |
| Lookup in progress | `loading` | Same |
| No file for the typed name | `unknown` | "No demo autopsy for this package" plus three example buttons |
| File exists but fails `isVerdict` | `error` | Message plus Retry (Requirement 7.4) |
| Unexpected exception in lookup or render | `error` | Caught in `main.ts` |

- Only the `verdict` state can show ALLOW, a LIVING tag or a green (Ectoplasm) element. `render` for `empty`, `loading`, `unknown` and `error` uses no Ectoplasm class.
- Retry calls `submit` again with the last name. If there was no last name, it returns to `empty`.
- The guard rejects instead of repairing. Unknown shapes never get a default favorable value.

## Milestone 3 Design: haunted house, timeline, chronology

Milestone 3 adds three views under the verdict card for a `verdict` state: the Haunted_House (SVG), the Timeline and the Text_Chronology. It also adds two demo fixtures and one style fix (Requirements 5, 6, 12, 13).

### Decisions

- **Milestone 1 modules stay as they are.** `verdictView` still never reads `signals` or `seams`. A new pure module `autopsyView` reads the signals. `PageState` gets an optional `autopsy` field on the `verdict` variant, so milestone 1 tests that build a `verdict` state without it keep passing.
- **Pure view models, thin DOM.** `houseView`, `timelineView` and `chronology` are pure and DOM-free. `houseSvg.ts` and `render.ts` only turn them into nodes.
- **Strict CSP.** `vercel.json` sets `style-src 'self'`. Nothing in the new code sets a `style` attribute, writes `element.style`, or adds a `<style>` element. Looks come from classes in `styles.css` (Requirement 13).
- **No `innerHTML`.** SVG nodes come from `document.createElementNS("http://www.w3.org/2000/svg", tag)`. Text comes from `textContent`.
- **Always five rooms.** The house shows what was checked, not only what was found. Dark rooms keep the "○" marker, and the legend ends with one "Nothing found in: ..." line.
- **Drawing and text are separate.** The SVG is a small house with numbered lit rooms. Evidence text lives in an HTML legend beside it, so long values wrap with normal CSS and no text-wrapping code is needed.
- **No loop animation.** No SMIL, no CSS animation, no `requestAnimationFrame`.
- **Full evidence lives in the chronology.** A room has limited space. The chronology lists every evidence item, so no information is lost.

### File layout (additions)

```
apps/web/src/
├── houseView.ts      pure: Verdict -> HouseView | undefined
├── timelineView.ts   pure: Verdict -> TimelineView | undefined
├── chronology.ts     pure: HouseView + TimelineView -> ChronologyEntry[]
├── autopsyView.ts    pure: Verdict -> AutopsyView (combines the three above)
├── houseSvg.ts       buildHouseSvg() and roomNumbers() (createElementNS)
├── render.ts         + renderHouseLegend, renderTimeline, renderChronology, renderAutopsy
├── main.ts           resolve() passes autopsyView(verdict)
└── styles.css        + button font, house, timeline, chronology classes
apps/web/test/
├── verdictArb.ts            shared fast-check Verdict arbitrary (helper, not a test)
├── m3Fixtures.test.ts       possessed and snooper fixtures
├── houseView.test.ts        one unit test per room, healthy has no house
├── houseSvg.test.ts         SVG structure, numbers, accessibility
├── house.property.test.ts   property 3
├── chronology.test.ts       property 4
├── autopsyRender.test.ts    page level: no house for healthy, timeline, no style attribute
└── safeRendering.test.ts    source and CSS smoke checks
demo/verdicts/
├── npm__demo-possessed-lib.json   updated
└── npm__demo-snooper-lib.json     new
```

### houseView.ts

```ts
import type { SignalId, Verdict } from "@phantom/core";

export type RoomId = "entrance" | "attic" | "bedroom" | "cellar" | "study";
export type EyeSignalId = Extract<SignalId, `eye.${string}`>;

export interface RoomEvidence { label: string; value: string }

export interface RoomView {
  room: RoomId;
  roomName: string;        // "Entrance", "Attic", ...
  signalId: EyeSignalId;
  topic: string;           // plain words, no organ name
  lit: boolean;
  evidence: RoomEvidence[]; // empty when dark
}

export interface HouseView { rooms: RoomView[] } // always 5, in ROOMS order

export const ROOMS: readonly { room: RoomId; roomName: string; signalId: EyeSignalId; topic: string }[];
export function houseView(v: Verdict): HouseView | undefined;
```

`ROOMS` (fixed order, also the chronology order):

| Room | Signal | Topic text |
|---|---|---|
| Entrance | `eye.install_script` | install script |
| Attic | `eye.network` | network call |
| Bedroom | `eye.secret_access` | secret file access |
| Cellar | `eye.obfuscation` | obfuscated code |
| Study | `eye.unexpected_binary` | unexpected binary |

Rules:

- Returns `undefined` when the Verdict has none of the five `eye.*` ids. The page then shows the Requirement 5.3 text and no house.
- A room is lit when at least one signal with its id exists. If several signals share an id, their evidence is concatenated in Verdict order.
- A signal that has a missing or non-array `evidence` is treated as having no items. The room stays lit, because the signal exists. The renderers then show "No evidence recorded" for it. The type guard `isVerdict` is shallow, so this keeps the view total.
- Signal ids outside the five (including other organs) are ignored here.

### timelineView.ts

```ts
export interface TimelineView {
  cutoff?: string;          // value of the "training cutoff" evidence
  firstPublished?: string;  // value of the "first published" evidence
}
export function timelineView(v: Verdict): TimelineView | undefined;
```

- Looks only at `clock.born_after_cutoff` signals. For each label it takes the first matching evidence item in Verdict order.
- Returns `undefined` when no such signal exists or when neither label is found (Requirement 6.2).
- Values are copied verbatim. The ISO timestamp `2026-11-24T08:15:00.000Z` is shown as is, so the chronology can contain the same string.

### chronology.ts

```ts
export interface ChronologyEntry {
  kind: "date" | "finding";
  where: string;   // "Model memory", "Package birth", "Entrance (install script)"
  label: string;   // evidence label
  value: string;   // evidence value, verbatim
}
export function chronology(house: HouseView | undefined, timeline: TimelineView | undefined): ChronologyEntry[];
```

Order (Requirement 6.3): `training cutoff`, `first published`, then every evidence item of each lit room in `ROOMS` order. Dates that are missing are skipped, not invented. An empty array means the section is omitted (Requirement 6.5).

### autopsyView.ts

```ts
export interface AutopsyView {
  house?: HouseView;
  timeline?: TimelineView;
  chronology: ChronologyEntry[];
  failed?: boolean;
}
export function autopsyView(v: Verdict): AutopsyView;
```

Calls the three pure functions. It does not throw for any Verdict-shaped input. If building the autopsy fails anyway, it returns `{ chronology: [], failed: true }` and `renderAutopsy` shows "Autopsy details are unavailable for this verdict." instead of a silent gap (security review finding, fixed after review). The verdict card is never affected.

### houseSvg.ts

```ts
import type { ColorToken } from "./verdictView";

export function roomNumbers(house: HouseView): Map<RoomId, number>; // lit rooms only, 1.. in ROOMS order
export function buildHouseSvg(house: HouseView, opts: { packageName: string; color: ColorToken }): SVGSVGElement;
```

`roomNumbers` gives each lit room its number: 1, 2, ... in `ROOMS` order, counting only lit rooms. Dark rooms get no number. The SVG and the legend both call it, so they always agree. It is pure and has no DOM dependency.

`buildHouseSvg` draws the house **seen from above**: a floor plan in a moonlit garden, as wide as the page. It was redesigned by hand after two reviews (a compact house, then a side view) looked too small and too plain; see the journal.

```
<svg class="house house-<color>" viewBox="0 0 800 560" role="img" aria-labelledby="house-title house-desc">
  <title id="house-title">Haunted house for <packageName>, seen from above</title>
  <desc id="house-desc">Entrance, install script: found, number 1. ...</desc>
  <defs>  light, moonlight, vignette and beam gradients (ph-lit, ph-moonlight, ph-vignette, ph-beam), blur filters (ph-glow, ph-soft)  </defs>
  <g class="scenery" aria-hidden="true">  garden, moonlight, fence, path, gate, graves, trees, pumpkins, mist, vignette, house shadow  </g>
  <g class="house-floors" aria-hidden="true">  one floor + texture per room  </g>
  <g class="room room-<id> room-lit|room-dark room-order-<n>">
    <title>sentence + evidence</title>
    <rect class="room-floor"/>
    <g class="room-light"> halo (blurred) + glow (light gradient) </g>      <!-- lit only -->
    <g class="room-furniture" aria-hidden="true"> bed, crates, desk, stairs... </g>
    <rect class="room-box"/>
    <text class="room-name">Bedroom</text><text class="room-topic">secret file access</text>
    <circle class="room-badge"/><text class="room-mark">1</text>       <!-- "○" when dark -->
  </g>
  ... four more rooms
  <g class="house-walls" aria-hidden="true"> outer wall, front door, inner door gaps </g>
</svg>
```

Plan (viewBox 800 x 560; the house is x 120-680, y 60-460; the front door is on the bottom wall of the entrance):

| Room | Position | Box |
|---|---|---|
| Bedroom | back left | 120, 60, 230 x 200 |
| Attic | back right | 350, 60, 330 x 200 |
| Study | front left | 120, 260, 230 x 200 |
| Entrance | front middle, front door | 350, 260, 160 x 200 |
| Cellar | front right, stairs down | 510, 260, 170 x 200 |

- Depth and light, without extra objects: a vignette darkens the garden corners, a blurred shadow lifts the house, all floors are drawn first (`house-floors`, with faint planks, attic boards or cellar flagstones), so the light of a lit room can leak through its doorways onto the neighbours' floors, and a lit entrance throws a beam through the front door onto the garden path. Furniture of dark rooms is dimmed so lit rooms stand out.
- Each room shows its name and topic in its top band, a badge or "○" in its top right corner, and furniture below. Names and topics come from the `ROOMS` table in code.
- A lit room: blurred halo and light gradient in the verdict color, thick outline in the verdict color, name and furniture drawn in Night on the bright floor, a dark badge with a verdict-color ring and a Mist number. A dark room: dim floor, faded name, thin Mist outline, "○".
- Motion (Requirement 5.4): `.room-light`, the badge and the mark of lit rooms play `ph-light-on` (0.8 s, once) then `ph-flicker` (1 s, twice), delayed by the class `room-order-<n>` (0.3 s + 0.4 s per number). Everything ends within 5 s. `@media (prefers-reduced-motion: reduce)` sets `animation: none`.
- The only attributes that are not classes are geometry, `transform` on decoration, `fill="url(#ph-lit|ph-moonlight)"` and `filter="url(#ph-glow|ph-soft)"`, all fixed in code (Requirement 13.4). No `style` attribute, no `<style>`.

### render.ts (changes)

```ts
export type PageState = ... | { kind: "verdict"; view: VerdictView; autopsy?: AutopsyView };

function renderHouseLegend(house: HouseView, color: ColorToken): HTMLOListElement;
function renderTimeline(t: TimelineView): HTMLElement;
function renderChronology(entries: ChronologyEntry[]): HTMLElement;
function renderAutopsy(view: VerdictView, autopsy: AutopsyView): HTMLElement[];
```

- `renderAutopsy` returns the nodes to place after the card: the house section, the timeline, the chronology.
- House section: an `<h3>` "Where it misbehaves" (for an ALLOW verdict: "What the code analysis noticed" and a `<p class="house-note">` "None of this blocked the package.", Requirement 5.10), then a `<div class="house-layout">` holding the SVG from `buildHouseSvg` (full width, the section is wider than the text column) and, below it, the legend from `renderHouseLegend` (a grid of cards). When `autopsy.house` is undefined, a `<p>` "No static-analysis finding is available for this package." replaces the layout (Requirement 5.3). Its position is below the card, in the same live region.
- `renderHouseLegend` builds `<ol class="house-legend house-<color>">`, with `roomNumbers` from `houseSvg.ts`:
  - One `<li class="legend-item">` per lit room, in `ROOMS` order. Its head line is `● <number> <Room> · <topic>`, for example `● 1 Entrance · install script`. The `●` is in a `<span class="legend-mark">`.
  - Under the head line, a `<ul class="legend-evidence">` with one `<li>` per Evidence item as `label: value`, at most 3. If there are more, a last `<li class="legend-more">` reads `+N more, see chronology`, N being the number of items not shown. A lit room with no evidence shows `No evidence recorded`.
  - If at least one room is dark, a last `<li class="legend-dark">` reads `○ Nothing found in: <rooms>`, room names joined with ", " in `ROOMS` order. It is omitted when all five rooms are lit.
  - Values are set with `textContent` and wrap with normal CSS (`overflow-wrap: anywhere`).
- Timeline, when defined: a `<figure class="timeline">` with a `<figcaption>` "model memory ▸ package birth", and two `<div class="timeline-end">`. Each has the word ("training cutoff" or "first published") and the value in a `mono` span, or "unknown". A `▸` between them is `aria-hidden`.
- Chronology, when it has entries: a `<section class="chronology">` with an `<h3>` "Chronology" and an `<ol>`. Each `<li>` reads `<where>: <label> = <value>`. It is real text in the normal reading order.
- The `verdict` case of `stateContent` wraps card and autopsy nodes in one `<div>`. The other states are unchanged.
- No `setAttribute("style", ...)`, no `.style.` access and no `innerHTML` anywhere in the new code.

### main.ts (change)

`resolve` returns `{ kind: "verdict", view: verdictView(v), autopsy: autopsyView(v) }` for a found Verdict. Nothing else changes. `submit`, the lookup and the fetch-free path are untouched.

### styles.css (additions)

- `button { font: inherit; }`: the existing `button` rule gets this line (buttons were shown in a serif font).
- House classes: `.house-wall`, `.house-roof` and `.house-chimney` use `fill: var(--mist)` with `fill-opacity: 0.12` (a very faint Mist on the Night background) and a thin Mist stroke at low opacity. `.house-ground` is a Mist line. `.room-dark .room-box` is filled with `--night` and has a 1-unit Mist stroke. `.house-<color> .room-lit .room-box` is filled with the matching palette token (`--blood`, `--candle`, `--ectoplasm`, `--pumpkin`) and has a 4-unit Mist stroke. `.room-mark` is centered (`text-anchor: middle`, `dominant-baseline: central`), bold, 16px; `.room-lit .room-mark` is Night, `.room-dark .room-mark` is Mist. `.house { width: 280px; max-width: 100%; height: auto; flex: none; }`.
- Legend classes: `.house-layout { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-start; }` so the legend moves under the house on a narrow screen. `.house-legend { flex: 1 1 240px; }` with list spacing; `.legend-head` bold; `.legend-mark` colored by `.house-<color>` (Ectoplasm, Candle, Blood or Pumpkin on Night, all above 4.5:1); `.legend-evidence li` in `var(--font-mono)` with `overflow-wrap: anywhere`; `.legend-more` and `.legend-dark` in Mist.
- Timeline classes: `.timeline`, `.timeline-end`, `.timeline-word`. A flex row with a Mist border; values in `var(--font-mono)`. The ends are always separated by the `▸` and by words.
- Chronology: `.chronology` list spacing; values in `var(--font-mono)`.
- Contrast pairs: Night on Blood, Candle, Ectoplasm and Pumpkin (above 4.5:1, from the steering). Mist on Night 15.3.
- `@media (forced-colors: active)`: `.room-box` keeps its stroke, so lit and dark rooms still differ by the outline width, the number and the marker.
- No `animation`, `transition` or `@keyframes`.

### Demo fixtures

`npm__demo-possessed-lib.json` (updated), signals in this order:

| Signal | Strength | Evidence (label = value, source) |
|---|---|---|
| `eye.install_script` | strong | script = `node scripts/postinstall.js`, and location = `package.json:7`. Source of both: `demo/fixtures/eye/demo-possessed-lib/package.json` |
| `eye.network` | strong | network access = `scripts/postinstall.js:7`. Source: `demo/fixtures/eye/demo-possessed-lib/scripts/postinstall.js` |
| `clock.born_after_cutoff` | weak | training cutoff = `2024-06`, source `https://developers.openai.com/api/docs/models/gpt-oss-120b` (from `data/clock.json`, model `openai/gpt-oss-120b`). First published = `2026-11-24T08:15:00.000Z`, source `demo/fixtures/registry/possessed.json` |

- The `clock` summary follows `buildSignal` in `clock.ts`: `demo-possessed-lib was created on 2026-11-24, after the 2024-06 training cutoff of openai/gpt-oss-120b.`
- The labels `script`, `location` and `network access` are the ones the Eye emits today (`eye.ts`). The `source` fields are the fixture file paths on purpose, because the page shows the evidence a reader can open in the repository (the Eye itself writes `package.json`).
- `observedAt`, `checkedAt`, headline and reasons stay as they are. The existing `seams` entry stays.
- The old values (`scripts/postinstall.js:3`) are replaced. The existing milestone 1 test asserts that every `eye.*` Evidence value matches `\S+:\d+$`. With real Eye output, the "script" value does not. Task 8.3 relaxes that assertion to "at least one Evidence value per `eye.*` signal names a file and a line", which is what Requirement 1.5 says.

`npm__demo-snooper-lib.json` (new): `package` `{ ecosystem: "npm", name: "demo-snooper-lib", normalizedName: "demo-snooper-lib", version: "1.0.0", source: "web" }`, BLOCK / POSSESSED, `contractVersion` `"1.0.0"`, `demo: true`, `policyVersion` `"0.1.0"`, `checkedAt` as the other files. Headline: `Possessed: this package reads your private key file.` (under 80 characters). Two reasons. One signal: `eye.secret_access`, strength `decisive`, Evidence label `secret file access`, value `index.js:5`, source `demo/fixtures/eye/demo-snooper-lib/index.js`. One `eye` seam. The label `secret file access` is chosen here because the Eye does not emit `eye.secret_access` yet; it should be aligned when it does.

`lookup` already finds this file because `import.meta.glob` loads every file in `demo/verdicts/`. No code change is needed for it, and `EXAMPLES` in `render.ts` stays at three names.

Note on earlier wording: Requirements 2.3 and 7.3 say "the three demo Verdicts". With a fourth file, the typed lookup also matches `demo-snooper-lib`. That is intended (Requirement 12.6) and the older wording is not edited.

### Error handling (milestone 3)

| Situation | Behaviour |
|---|---|
| Verdict with no `eye.*` signal | Text "No static-analysis finding is available for this package." and no house (5.3) |
| Verdict with no `clock.born_after_cutoff` evidence | No timeline (6.2) |
| Timeline with one date missing | That end shows "unknown" |
| Signal with missing or non-array evidence | Treated as empty. A lit room shows "No evidence recorded" |
| No timeline and no lit room | No chronology section (6.5) |
| Lit room with more than 3 evidence items | Legend shows 3, then "+N more, see chronology". Full text in the chronology |
| Very long evidence value | Wrapped by CSS in the legend. Full text in the chronology |

The house never adds a favorable signal. A ghost or healthy Verdict gets the 5.3 text, never a house of dark rooms that could read as "scanned and clean".

## Milestone 2 Design: seam badges, normalize, self-hosted fonts

Milestone 2 adds the Seam_Badges under the card, replaces the as-typed lookup key with `normalize` from `@phantom/core`, and self-hosts the three fonts (Requirements 2.5, 2.7, 3.7, 3.8, 3.13, 4, 9.5, 9.6).

### Decisions

- **One new pure module for badges.** `seamBadges.ts` reads `verdict.seams`. `verdictView` is not changed, so it keeps its milestone 1 promise of never reading `signals` or `seams`. `PageState` gets an optional `seams` field on the `verdict` variant, like `autopsy`, so earlier tests that build a `verdict` state without it keep passing.
- **Organ names live in one table.** The display names are a constant in `seamBadges.ts`. Organ names appear nowhere else in `apps/web/src` (Requirement 4.3).
- **One normalization function, and it is not ours.** `demoStore.ts` imports `normalize` from `@phantom/core`. `apps/web` defines no normalization code (Requirements 2.6, 9.5, technical rule "one engine").
- **Browser-safe import path.** The `@phantom/core` entry point re-exports the providers and the seance, which import `node:fs`, `node:path` and `node:zlib`. A probe build that imported `normalize` from the entry point failed (`"readFile" is not exported by "__vite-browser-external"`, from `registry.ts`). So `packages/core/package.json` gains one subpath export, `"./normalize": "./src/normalize.ts"`, and `apps/web` imports `normalize` from `@phantom/core/normalize`. `normalize.ts` has a single type import, and the probe build through the subpath was about 1 KB with no Node module. Type-only imports from the entry point are erased at build time and stay allowed (Requirement 9.6).
- **No inlined fonts.** `apps/web/vite.config.ts` sets `build.assetsInlineLimit: 0`, so Vite never turns a small font file into a `data:` URL that CSP `font-src 'self'` would block.
- **Fonts are npm packages.** `@fontsource/*` ships the `@font-face` rules and the woff2 files. Vite copies the files into `dist`, so the page loads fonts from its own origin (CSP `font-src 'self'`).

### File layout (additions and changes)

```
apps/web/
├── package.json          + @fontsource/inter, @fontsource/jetbrains-mono, @fontsource/creepster
├── vite.config.ts        new: build.assetsInlineLimit 0
├── src/
│   ├── seamBadges.ts     new, pure: Verdict -> SeamBadgeView[]
│   ├── demoStore.ts      lookup uses normalize("npm", name)
│   ├── render.ts         + renderSeamBadges; verdict case places badges between card and autopsy
│   ├── main.ts           + font imports; resolve passes seamBadges(verdict)
│   └── styles.css        + font stacks, h1 font, seam badge classes
└── test/
    ├── seamBadges.test.ts       badge view and rendering tests
    ├── demoStore.test.ts        lookup tests (updated)
    ├── demoMode.test.ts         property 1 oracle updated
    └── bundleSafety.test.ts     no remote font, no inlined font, browser-safe core imports

packages/core/
└── package.json          + "./normalize" subpath export (one line, nothing else)
```

### seamBadges.ts

```ts
import type { Organ, Verdict } from "@phantom/core";

export const ORGAN_NAMES: Record<Organ, string> = {
  registry: "Registry", osv: "OSV", name: "Name", grimoire: "Grimoire",
  ledger: "Ledger", clock: "Clock", medium: "Medium", eye: "Eye",
};

export interface SeamBadgeView {
  organ: Organ;
  organName: string;           // ORGAN_NAMES[organ]
  worlds: [string, string];    // verbatim
  text: string;                // `${organName} · ${worlds[0]} × ${worlds[1]}`
}

export function seamBadges(v: Verdict): SeamBadgeView[];
```

Rules:

- One entry per `Seam`, in Verdict order. No de-duplication.
- `seams` empty or not an array returns `[]` (the guard `isVerdict` is shallow).
- A seam whose organ is not in `ORGAN_NAMES`, or whose `worlds` is not two strings, is skipped. A badge is decoration, so a malformed one is dropped instead of shown half-built. The function never throws.
- `worlds` are copied verbatim. They are text, never markup.

### demoStore.ts (change)

```ts
import { normalize } from "@phantom/core/normalize";

export function lookup(name: string): LookupResult {
  const normalized = normalize("npm", name);
  if (normalized === "") return { kind: "unknown" };
  const key = `npm__${normalized}`;
  // unchanged: store.has(key), isVerdict
}
```

- `normalize` trims, lowercases and cuts a trailing `@version` for npm. `  Demo-Ghost-Lib ` and `demo-ghost-lib@1.0.0` both find `demo-ghost-lib`.
- An empty result (empty or whitespace name, which `normalize` returns as `""`) gives `unknown` without a lookup (Requirement 2.7).
- The `Map` still protects against prototype keys: `constructor` gives the key `npm__constructor`, which is absent.
- This is the first runtime import from `@phantom/core` in `apps/web`, and it goes through the `@phantom/core/normalize` subpath (see Decisions). Earlier statements that milestone 1 uses `import type` only stay true for milestone 1. `@phantom/core` is already a `workspace:*` dependency of `apps/web`, so only `packages/core/package.json` changes, to add the subpath.
- The button handlers still pass fixed lowercase names, so they are unaffected.

### render.ts and main.ts (changes)

```ts
export type PageState = ... | { kind: "verdict"; view: VerdictView; autopsy?: AutopsyView; seams?: SeamBadgeView[] };

export function renderSeamBadges(badges: SeamBadgeView[]): HTMLElement | undefined;
```

- `renderSeamBadges` returns `undefined` for an empty list, so no empty container exists (Requirement 4.4). Otherwise it builds `<ul class="seam-badges">` with `document.createElement`, and one `<li class="seam-badge">` per entry whose `textContent` is `badge.text`. The `<ul>` has no organ name in an attribute.
- The `verdict` case of `stateContent` builds the wrapper when there are badges or an autopsy: card, then the badge list, then the autopsy nodes. With neither, it returns the card alone, as in milestone 1.
- `main.ts` `resolve` adds `seams: seamBadges(result.verdict)`. Nothing else in `submit` changes.
- `main.ts` also imports the font CSS, before `./styles.css` so the page rules win:

```ts
import "@fontsource/inter/400.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/creepster/400.css";
import "./styles.css";
```

### Fonts

- Packages: `@fontsource/inter`, `@fontsource/jetbrains-mono`, `@fontsource/creepster`, as `dependencies` of `apps/web`. The lockfile is updated and committed (CI uses `--frozen-lockfile`).
- The weight files imported are Inter 400 and 700, JetBrains Mono 400 and Creepster 400. Each CSS file declares `@font-face` with `src: url(./files/...woff2)`. Vite resolves those URLs and emits the files into `dist/assets`.
- `styles.css` tokens (the existing `--font-text` and `--font-mono` change, and one token is added):

```css
--font-text: "Inter", system-ui, sans-serif;
--font-mono: "JetBrains Mono", ui-monospace, monospace;
--font-title: "Creepster", system-ui, sans-serif;
```

- `h1 { font-family: var(--font-title); }` and a font size of at least 32px (`2.5rem`, which is 40px at the default root size). No other selector uses `--font-title`.
- Package names, values and commands already use `.mono` and the mono token. The seam badge worlds are plain text and use the text font.
- Fallbacks stay in each stack (Requirement 3.13).
- The house SVG classes `.room-name`, `.room-topic` and the mark use `--font-text`, so they pick up Inter with no change to those rules.
- Vite inlines assets smaller than 4 KiB as `data:` URLs by default, and some subset files (for example `latin-ext` of Creepster) can be that small. CSP `font-src 'self'` blocks `data:` fonts, so `vite.config.ts` sets `assetsInlineLimit: 0`. `bundleSafety.test.ts` checks that setting, and the milestone 2 checkpoint checks the built CSS for `data:font`.

### Seam badge styling

- `.seam-badges`: a flex row with wrap and a gap, no list marker, a small top margin.
- `.seam-badge`: transparent background (no fill), `1px dashed` border in Mist at reduced opacity, rounded corners, Mist text on Night (15.3:1), `font-size: 0.85rem`, `overflow-wrap: anywhere`. The dashed border is the "stitch". No class uses a verdict color, so the Night-on-fill rule does not apply and no organ gets a colored badge.
- `@media (forced-colors: active)`: `.seam-badge` keeps its border, so badges stay visible.
- Classes only. No `style` attribute and no `<style>` element (Requirement 4.7, 13.3).

### Error handling (milestone 2)

| Situation | Behaviour |
|---|---|
| Verdict with no seams | No badge and no container (4.4) |
| `seams` missing or not an array | Treated as empty |
| Seam with an unknown organ or malformed `worlds` | Skipped |
| Typed name empty after `normalize` | `unknown` state (2.7) |
| Typed name with case, spaces or `@version` | Found when the normalized name matches a demo file (2.5) |

## Milestone 4 Design: online mode and check endpoint

Milestone 4 adds one serverless function that runs the engine, and an online path in the page. Demo mode is untouched (Requirements 10 and 14).

### Decisions

- **One engine.** The function runs `check` from `@phantom/core`, through the Engine_Bundle (see "Engine bundle"). It reimplements no check and builds no verdict (technical rule "one engine").
- **No value import from core in `api/`.** Vercel does not compile the TypeScript of `@phantom/core`, so a value import from `@phantom/core` or `@phantom/core/normalize` in any `api/` file crashes the function at startup. The only exception is `api/_lib/engine/entry.ts`, the source of the bundle. `handleCheck` receives `check` and `normalize` as a required `deps` argument.
- **Thin adapter, pure handler.** `api/check.ts` only reads the request and writes the response. `api/_lib/handleCheck.ts` holds the logic as a pure function with an injectable `check`, so no test touches the network. The `_lib` folder starts with an underscore, so Vercel does not publish it as a route.
- **Same origin.** The page calls `/api/check` on its own origin. CSP `connect-src 'self'` already allows it, so `vercel.json` headers stay as they are. No CORS header is needed.
- **Build-time flag.** Online mode exists only when `import.meta.env.VITE_PHANTOM_ONLINE === "1"` at build. Any other value is demo mode, so Property 1 stays true for every default build. No runtime switch exists.
- **No fixtures on the server.** The context has no `fixturesDir`. The Medium returns nothing without it, so it never contacts Groq and nothing is written to disk.
- **Fail-safe.** Every failure path of the page ends in the existing `error` state. Only a status 200 with a body accepted by `isVerdict` can reach the `verdict` state, so a failure can never show ALLOW (Requirement 10.3, 10.11).
- **Reuse, no new guard.** The page validates the response with the existing `isVerdict` from `demoStore.ts`. It already checks `action`, `diagnosis`, `headline`, and that `reasons`, `signals` and `seams` are arrays.
- **No `@vercel/node` dependency.** `api/check.ts` types the request and response with two small local interfaces, so `pnpm lint` needs no extra package.

### Spike outcome (task 9.1)

Spike 1 failed: on Vercel, `POST /api/check` crashed at startup with `ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/node_modules/@phantom/core/src/index.ts' imported from /var/task/api/check.js`. Vercel compiles `api/*.ts` but not the TypeScript of `@phantom/core`, a monorepo package that sits in `node_modules`. Node alone fails locally too, because the internal imports (`./types.js`) point at `.ts` files. Evidence: `docs/preuves/2026-11-30-ange-s8-m4-spike1-startup-error.png`.

Spike 2, done by hand and kept on the branch, fixed it with the Engine bundle below. On the Vercel preview: `demo-healthy-lib` gave 200 BLOCK GHOST (940 ms cold start, the real registry has no such package), `left-pad` gave 200 ALLOW LIVING (306 ms), `GET` gave 405, and an invalid body gave 400 with no stack trace. Evidence: `docs/preuves/2026-11-30-ange-s8-m4-spike.png`. No plan B is needed.

### Engine bundle

**Why.** The function must run `check` from `@phantom/core`, and Vercel cannot run that package as TypeScript source. The engine is therefore bundled into one JavaScript file at install time.

**Parts.**

- `api/_lib/engine/entry.ts` re-exports `check` from `@phantom/core` and `normalize` from `@phantom/core/normalize`. It is the only file in `api/` with a value import from core.
- `scripts/build-engine.mjs` bundles `entry.ts` with esbuild (root devDependency `0.21.5`) into `api/_lib/engine/dist/engine.mjs`. The `dist/` folder is git-ignored, so the bundle is never committed.
- `api/check.ts` loads the bundle with a dynamic `import()`. The path sits in a constant (`ENGINE_PATH`), so the Vercel compiler does not try to resolve it. Types come from `import type` only.

**Path depth (four levels).** `engine.mjs` lives at `api/_lib/engine/dist/`, four folders below the repository root. `packages/core/src/seance/grimoireFile.ts` is also four folders below the root (`packages`, `core`, `src`, `seance`). The Grimoire provider builds its path as `new URL("../../../../grimoire/grimoire.json", import.meta.url)`. Once the code is inside the bundle, `import.meta.url` is the bundle URL, and the same four `..` still land on `grimoire/grimoire.json` at the root. Moving the bundle to a different depth would break the Grimoire. `engine.test.ts` (task 9.18) guards this.

**installCommand.** `vercel.json` sets `"installCommand": "pnpm install --frozen-lockfile && node scripts/build-engine.mjs"`. The bundle is built right after the install, before any Vercel build step, so it exists when the function is packaged.

**includeFiles.** `"includeFiles": "{data,grimoire,api/_lib/engine/dist}/**"` ships the Clock data, the Grimoire and the bundle with the function. The bundle is loaded by a dynamic import with a constant path, so Vercel's file tracing does not see it and it has to be listed.

**Loading.** `api/check.ts` loads the bundle on the first request and keeps it in memory. If the load fails, the adapter answers 500 `Check failed` with no error text and no path (Requirement 14.17).

### File layout (additions and changes)

```
api/
├── check.ts                       thin Vercel adapter, loads the engine bundle (task 9.4)
└── _lib/
    ├── handleCheck.ts             parseCheckBody() and handleCheck(), no value import from core
    ├── handleCheck.test.ts        unit tests
    ├── handleCheck.property.test.ts   property 5
    ├── apiSafety.test.ts          smoke: no console call, no body logging, no value import from core
    └── engine/
        ├── entry.ts               re-exports check and normalize (already on the branch)
        ├── engine.test.ts         builds the bundle and runs it under plain Node (task 9.18)
        └── dist/engine.mjs        built file, git-ignored

scripts/
└── build-engine.mjs               esbuild bundle of entry.ts (already on the branch)

apps/web/
├── src/
│   ├── onlineClient.ts            isOnlineMode(), ONLINE_TIMEOUT_MS, fetchVerdict()
│   └── main.ts                    online path, request source, stale response guard
└── test/
    ├── onlineClient.test.ts       unit tests
    ├── onlineMode.test.ts         page tests (one fetch, loading, errors, timeout, demo isolation)
    └── onlineMode.property.test.ts   property 6

package.json         + "@phantom/core": "workspace:*" (so entry.ts resolves it), + esbuild 0.21.5 (devDependency)
vercel.json          + "installCommand" and "functions" entry
vitest.config.ts     + "api/**/*.test.ts"
tsconfig.json        + "api"
.env.example         + VITE_PHANTOM_ONLINE
```

`apps/web/src/render.ts` and the `PageState` type do not change: the `loading` ("Summoning…"), `error` and `verdict` states already exist.

### api/_lib/handleCheck.ts

```ts
import type { CheckContext, Ecosystem, PackageRef, Verdict } from "@phantom/core";

export interface CheckDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  normalize: (ecosystem: Ecosystem, name: string) => string;
}
export interface HandlerResult {
  status: number;
  body: Verdict | { error: string };
}

export const MAX_NAME_LENGTH = 214;

export function parseCheckBody(body: unknown): { ecosystem: Ecosystem; name: string } | undefined;
export async function handleCheck(
  method: string | undefined,
  body: unknown,
  deps: CheckDeps,
): Promise<HandlerResult>;
```

`handleCheck.ts` has only `import type` from `@phantom/core`. `deps` is required and has no default: a default would need a value import from core, which crashes on Vercel. Production passes the functions from the Engine_Bundle. Tests pass `normalize` from `@phantom/core/normalize` (tests run under Node, where that import is allowed) and a stub `check`.

`handleCheck` is the only function with logic. Order of the rules:

| Step | Condition | Result |
|---|---|---|
| 1 | `method !== "POST"` | `405`, `{ error: "Method not allowed" }` |
| 2 | `parseCheckBody` returns `undefined` | `400`, `{ error: "Invalid request" }` |
| 3 | `deps.normalize(ecosystem, name) === ""` | `400`, `{ error: "Invalid request" }`, `check` not called |
| 4 | `deps.check(ref, ctx)` throws or rejects | `500`, `{ error: "Check failed" }` |
| 5 | otherwise | `200`, the Verdict from `check`, unchanged |

- `parseCheckBody` accepts only a non-null, non-array object whose `ecosystem` is `"npm"` or `"pypi"` and whose `name` is a string with 1 to 214 characters (`name.length`). Extra fields are ignored. It never throws, whatever the input type (string, number, `null`, array, object with getters is not a concern because the body is parsed JSON).
- Messages are fixed strings. They never contain the input, an error message or a stack. The `catch` of step 4 does not read the caught value.
- The ref: `{ ecosystem, name, normalizedName: deps.normalize(ecosystem, name), source: "web" }`. No `version`, no `rawCommand`, no `intent`.
- The context: `{ now: new Date(), offline: false, timeoutMs: 4000 }`. No `fixturesDir`, no `model`.
- Step 3 is not in the original rule list. A name such as `"   "` has 3 characters, passes step 2 and normalizes to an empty name, which no registry can answer. Rejecting it is the safe choice. Without it `check` would see an empty `normalizedName`.
- The handler never adds, removes or edits a field of the Verdict, and never builds one itself. This is what makes Property 5 true.
- The handler writes no log and touches no file.

### api/check.ts

```ts
import type { CheckDeps } from "./_lib/handleCheck";
import { handleCheck } from "./_lib/handleCheck";

interface Req { method?: string; body?: unknown }
interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): Res;
  send(body: string): Res;
}
const ENGINE_PATH = "./_lib/engine/dist/engine.mjs";
export default async function handler(req: Req, res: Res): Promise<void>;
```

- Loads the Engine_Bundle with `import(ENGINE_PATH)` on the first request and keeps the result in a module variable. The path is a constant so the compiler does not resolve it. A failed load is not kept, so the next request tries again. The module has no value import from `@phantom/core`.
- If the load fails, it sends 500 `{ "error": "Check failed" }` with the same three headers, and no error text.
- Reads `req.method`. Reads `req.body` inside a `try`. Vercel parses a JSON body into `req.body`, and an invalid JSON body may be rejected by the runtime or may throw when the property is read. A throw is treated as body `undefined`, which gives a 400 from the handler. The spike confirmed that an invalid body returns 400 with no stack trace.
- Calls `handleCheck(req.method, body, { check, normalize })` with the two functions from the bundle, then sets the three headers, the status, and sends `JSON.stringify(result.body)`.
- For status 405 it also sets `Allow: POST` (HTTP requires it). This is the only header beyond the three of Requirement 14.10.
- No `console` call, no logging of `req`, `req.body` or errors.

### vercel.json

Add two keys, keep everything else:

```json
"installCommand": "pnpm install --frozen-lockfile && node scripts/build-engine.mjs",
"functions": {
  "api/check.ts": { "includeFiles": "{data,grimoire,api/_lib/engine/dist}/**", "maxDuration": 20 }
}
```

`includeFiles` ships `data/clock.json`, `grimoire/*` and the bundle with the function. The Clock and Grimoire providers read their files from disk (`data/clock.json`, `grimoire/grimoire.json`). `maxDuration` 20 s is above the client timeout (15 s) and above the engine worst case: each provider is cut at `2 x timeoutMs` = 8 s by `check`. The root `package.json` gets `@phantom/core` as `workspace:*` so `entry.ts` can resolve it, and `esbuild` 0.21.5 as a devDependency; the lockfile is updated and committed. See "Engine bundle" for the reasons.

### Page side

`onlineClient.ts` (no DOM, no module state):

```ts
import type { Verdict } from "@phantom/core";

export const ONLINE_TIMEOUT_MS = 15000;
export function isOnlineMode(flag: unknown): boolean;   // flag === "1"
export async function fetchVerdict(name: string, signal: AbortSignal): Promise<Verdict>; // throws on any failure
```

- `fetchVerdict` calls `fetch("/api/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ecosystem: "npm", name }), signal })`. The URL is a fixed relative path, so the request is same-origin.
- It throws when `fetch` rejects, when `response.ok` is false or `response.status !== 200`, when the body is not JSON, and when `isVerdict` rejects the body. It returns the body only when all checks pass. The caller does not distinguish failure causes: all go to the same `error` state, so no error text from the server is ever shown.
- The `import type` rule holds: only `Verdict` is imported from `@phantom/core`, as a type.

`main.ts`:

- `const ONLINE = isOnlineMode(import.meta.env.VITE_PHANTOM_ONLINE)`, read once when the module loads. Tests change it with `vi.stubEnv` and a fresh import (`vi.resetModules`).
- State kept: `last = { name, source: "demo" | "online" }`, and `current: AbortController | undefined`.
- Handlers:

| Handler | Demo build | Online build |
|---|---|---|
| `onSubmit(name)` | demo lookup, as today | online request |
| `onExample(name)` | demo lookup | demo lookup (10.8) |
| `onSuggestion(name)` | demo lookup | same source as `last.source` (10.9) |
| `onRetry()` | repeats `last` | repeats `last` with the same source (10.9) |

- Online request: abort `current`, create a new `AbortController`, show `loading`, start a 15 s timer that calls `abort()`, call `fetchVerdict`. On success show `resolveVerdict(verdict)` (the same `verdictView`, `autopsyView`, `seamBadges` call as the demo path, extracted so both paths share it). On any failure show `{ kind: "error", message: "Could not reach the checker. Try again." }`. The timer is cleared in a `finally`.
- Stale response guard: after each `await`, the code checks that its controller is still `current` and not aborted. If not, it returns without touching the page (10.7).
- The demo path stays synchronous and calls no `fetch`. In a build without the flag the online branch is unreachable: `ONLINE` is false and the handlers take the demo path.

### Error handling (milestone 4)

| Situation | Page state | Server |
|---|---|---|
| Network failure, DNS, offline | `error` + Retry | n/a |
| 15 s without answer | `error` + Retry (request aborted) | n/a |
| Status 400, 405, 500 or any status other than 200 | `error` + Retry | generic `{ error }` body, never read by the page |
| Status 200, body not JSON or not a valid Verdict | `error` + Retry | n/a |
| Status 200, valid Verdict of any action | `verdict` | the Verdict from `check` |
| Provider failure inside the engine | `verdict` (FOG or REVIEW from the Judge, never ALLOW) | `check` handles it |
| `check` throws | `error` + Retry | 500 generic |
| Engine bundle fails to load | `error` + Retry | 500 `Check failed`, no detail |
| New submission while one is in flight | earlier request aborted, its result ignored | n/a |

Server logs: none from our code. Vercel's own request log (method, path, status) is not under our control and does not include the body.

## Milestone Mapping

Consistent with Requirement 11.

| Milestone | Scope | Design impact |
|---|---|---|
| 1 | Requirements 1, 2 (except 2.5), 3 (except 3.7, 3.8, badges, house), 7, 8, 9 (except 9.5, 9.6) | Everything above |
| 2 | Requirements 4, 2.5, 2.7, 3.7, 3.8, 3.13, 9.5, 9.6 | New module `seamBadges`, `normalize` in the lookup, self-hosted fonts. See "Milestone 2 Design" |
| 3 | Requirements 5, 6, 12, 13 | New modules `houseView`, `timelineView`, `chronology`, `autopsyView`, `houseSvg`, render functions, two fixtures and CSS. See "Milestone 3 Design" |
| 4 | Requirements 10, 14 | New `api/` function and handler, `vercel.json` functions entry, `onlineClient.ts`, online path in `main.ts`. The demo path stays fetch-free. See "Milestone 4 Design" |

Milestones 1, 2, 3 and 4 are detailed.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Demo mode never calls fetch

*For any* string typed into the input and submitted in Demo_Mode, including empty, whitespace, unicode and path-like strings, the Autopsy_Page SHALL call `globalThis.fetch` zero times.

**Validates: Requirements 8.1, 8.2**

### Property 2: Non-ALLOW verdicts display at least one reason

*For any* `Verdict` with action REVIEW or BLOCK and 1 to 3 reasons, `verdictView` SHALL return a view whose `reasons` equal the verdict's reasons in the same order, so at least one reason is displayed.

**Validates: Requirements 1.7, 3.3, 9.2**

### Property 3: Each eye signal lights exactly its room

*For any* `Verdict`, whatever mix of `eye.*`, `clock.*` and other signals it has, the Haunted_House built for it has five rooms. The set of lit rooms equals the set of rooms mapped from the `eye.*` signal ids present in the Verdict. When none of the five `eye.*` ids is present, no house is built.

**Validates: Requirements 5.1, 5.2, 5.3, 5.6**

### Property 4: The chronology contains every evidence value shown

*For any* `Verdict`, the Text_Chronology contains every Evidence value of the five `eye.*` signals and every "training cutoff" and "first published" value of `clock.born_after_cutoff` that the Haunted_House and the Timeline display, verbatim and untruncated.

**Validates: Requirements 5.2, 5.10, 6.1, 6.3, 6.4**

### Property 5: The handler never invents an ALLOW

*For any* request body (any JSON value, including non-objects, wrong types, missing fields and long strings) and any method, `handleCheck` SHALL NOT throw. When the returned body has `action` equal to `"ALLOW"`, it SHALL be the exact Verdict that the injected `check` returned. Every response with a status other than 200 SHALL have a body with no `action`.

**Validates: Requirements 14.9, 14.12**

### Property 6: The page shows ALLOW only for a valid ALLOW Verdict

*For any* response of `/api/check` (any status, any body, including invalid JSON, a network failure and a timeout), the Autopsy_Page in Online_Mode SHALL show the ALLOW action word only when the status is 200 and the body is a valid Verdict whose action is ALLOW. In every other case it shows the `error` state.

**Validates: Requirements 10.3, 10.11**

## Testing Strategy

Tools: Vitest and fast-check, run through the root `pnpm test`. Tests use no real network. `apps/web` needs `vitest`, `fast-check` and a DOM environment (`happy-dom`) for `demoMode.test.ts` only.

- Test files that need the DOM declare `// @vitest-environment happy-dom` at the top of the file. The root Vitest config stays in the node environment.
- After adding dependencies (including `happy-dom` and the `@phantom/core` `workspace:*` dependency), `pnpm-lock.yaml` is updated and committed, because CI uses `--frozen-lockfile`.

Property tests (minimum 100 runs each, using the fast-check default or `numRuns: 100`). Each carries a tag comment:

1. `demoMode.test.ts`
   - Tag: `Feature: s8-autopsy-page, Property 1: Demo mode never calls fetch`.
   - Stub `globalThis.fetch` with `vi.fn()`. Mount the page, then for each `fc.string()` (plus `fc.unicodeString()`) submit it through the form. Assert `fetch` has 0 calls, and the state is `unknown` unless the string equals one of the three demo names.
2. `verdictView.test.ts`
   - Tag: `Feature: s8-autopsy-page, Property 2: Non-ALLOW verdicts display at least one reason`.
   - Arbitrary: build a `Verdict` (typed with the imported contract type) with `fc.constantFrom("REVIEW","BLOCK")` for action, `fc.array(fc.string({minLength:1}), {minLength:1, maxLength:3})` for reasons, any diagnosis, and an optional suggestion. Assert `view.reasons.length >= 1` and `view.reasons` deep-equals the input.

Unit tests (examples):

- `demoStore.test.ts`: the three files pass `isVerdict`. Healthy is ALLOW/LIVING. Ghost is BLOCK/GHOST with a `registry.not_found` signal and suggestion `demo-healthy-lib`. Possessed is BLOCK/POSSESSED with `eye.install_script` and `eye.network`, each with an Evidence value naming file and line. All have `demo: true`, a headline of at most 80 characters, and 1 to 3 reasons for non-ALLOW (0 to 3 for ALLOW). `isVerdict` rejects objects with a missing field, an unknown action, or four reasons. It accepts an ALLOW with 0 reasons and rejects a BLOCK with 0 reasons. `lookup("Demo-Ghost-Lib")` returns `unknown` (as typed, no normalization).
- `verdictView.test.ts`: table checks for the action and diagnosis mappings. ALLOW gives `✓` and `ectoplasm`. BLOCK gives `✗` and `blood`. POSSESSED gives `pumpkin`. Ghost fixture gives `suggestionText` `Did you mean demo-healthy-lib?`. Clicking the suggestion in the DOM test loads the healthy verdict.
- `render` checks (happy-dom): `empty`, `loading`, `unknown` and `error` outputs contain no "ALLOW", no "LIVING" and no `fill-ectoplasm` class. The `error` state has a Retry button. The verdict card contains the action word and icon as text.
- Smoke: `styles.css` and `index.html` contain no `http://` or `https://` font URL and no `@import`. `index.html` has `lang="en"`.

PBT is not used for `render` (DOM output) or CSS. Those use example and smoke tests.

### Milestone 2 tests

Tools and rules are the same as above. DOM tests start with `// @vitest-environment happy-dom`.

- `seamBadges.test.ts`:
  - One badge per `Seam`, in order. Possessed fixture gives one badge with text `Eye · static code analysis × package install scripts`. Ghost fixture gives two badges (`Registry · ...`, `Name · ...`).
  - The display name table covers the eight organs: registry, osv, name, grimoire, ledger, clock, medium and eye give Registry, OSV, Name, Grimoire, Ledger, Clock, Medium and Eye.
  - A Verdict with `seams: []` gives no badge and `renderSeamBadges` returns `undefined`. Rendering the page for it has no `.seam-badges` element.
  - Markup in `worlds` (for example `<img src=x onerror=1>`) stays text: the badge `textContent` contains the string and the root has no `<img>` and no `[style]` element.
  - Organ names only in badges: render the four fixtures, remove every `.seam-badge` element, and assert the remaining `textContent` matches none of the eight display names (case-sensitive, word boundaries). The `<title>` and `<desc>` of the house SVG are part of that text.
  - A seam with an unknown organ or malformed `worlds` is skipped and `seamBadges` does not throw.
- `demoStore.test.ts` (updated): the milestone 1 test "uses the name exactly as typed" is replaced. `lookup("Demo-Ghost-Lib")` now returns `found` with the ghost verdict. New cases: `lookup("  demo-ghost-lib  ")` is `found`, `lookup("DEMO-HEALTHY-LIB")` is `found`, `lookup("")` and `lookup("   ")` are `unknown`, `lookup("constructor")` stays `unknown`. The test imports `normalize` from `@phantom/core/normalize` to compute the expected key, and defines no normalization of its own.
- `demoMode.test.ts` (updated oracle): Property 1 still asserts zero `fetch` calls. Its "unknown unless it equals a demo name" check now compares `normalize("npm", value)` (imported from `@phantom/core/normalize`) to the demo names, and adds `demo-snooper-lib` to the list.
- `bundleSafety.test.ts` (smoke, reads source files): `index.html`, `styles.css` and `main.ts` contain neither `fonts.googleapis.com` nor `fonts.gstatic.com`. `main.ts` imports the four font CSS files, `styles.css` has no `@import` and no `http://` or `https://` URL, and `vite.config.ts` sets `assetsInlineLimit: 0`. No file in `apps/web/src` has a value import from the `@phantom/core` entry point (only `import type`, or `@phantom/core/normalize`), and `packages/core/src/normalize.ts` has no value import. Vitest runs under Node, where the entry point loads fine, so without this test a browser-breaking import would pass every test.

PBT is not added for milestone 2. Property 1 already covers any typed string, and the badge and font checks are example and smoke tests.

### Milestone 3 tests

Tools and rules are the same as above. DOM tests start with `// @vitest-environment happy-dom`.

Shared helper `apps/web/test/verdictArb.ts` exports a fast-check arbitrary for a contract-conforming `Verdict` (typed with the imported `Verdict`): any action and diagnosis, 0 to 8 signals with ids drawn from all `SignalId` values (so `eye.*`, `clock.born_after_cutoff` and noise mix), each with 1 to 3 Evidence items whose `label` and `value` come from `fc.string({ minLength: 1 })` plus a few markup-like strings (`<img src=x onerror=1>`, `a&b`, long strings without spaces). Duplicated signal ids are allowed.

Property tests (at least 100 runs, tag comment on each):

1. `house.property.test.ts`
   - Tag: `Feature: s8-autopsy-page, Property 3: Each eye signal lights exactly its room`.
   - For each generated Verdict, call `houseView` and `buildHouseSvg`. Assert five `.room` elements when a house exists, and that the set of `.room-lit` room ids equals the set expected from the Verdict's `eye.*` ids. Assert the numbers written in the lit rooms are exactly 1 to k in `ROOMS` order, where k is the number of lit rooms. Assert no house when no `eye.*` id is present.
2. `chronology.test.ts`
   - Tag: `Feature: s8-autopsy-page, Property 4: The chronology contains every evidence value shown`.
   - Render the autopsy with `renderAutopsy`. Collect the expected values (Evidence of the five `eye.*` ids, and the first "training cutoff" and "first published" values of `clock.born_after_cutoff`). Assert each one is a substring of the chronology `textContent`.

Unit tests (examples):

- `houseView.test.ts`: one test per room, using a minimal Verdict with a single signal (entrance, attic, bedroom, cellar, study). Only that room is lit, and its evidence is copied in order. Possessed fixture: entrance and attic lit. Snooper fixture: only bedroom lit. Healthy and ghost fixtures: `houseView` returns `undefined`. Duplicate signal ids are merged. A signal with no evidence array gives a lit room with no items.
- `houseSvg.test.ts`: the SVG root has `role="img"`, a `<title>` and a `<desc>`, and its namespace is the SVG namespace (nodes made by `createElementNS`). Each of the five rooms has a `<title>`. Each lit room is a `.room-lit` element whose text is its number, numbered 1.. in `ROOMS` order (possessed: entrance is 1, attic is 2; snooper: bedroom is 1). Each dark room is a `.room-dark` element whose text is "○". The visible text of the SVG is only the marks (numbers and "○"): no "Nothing found" and no evidence. The `<desc>` has one sentence per room. No text contains an organ name (`eye`, `clock`, `grimoire`, `medium`, `ledger`, `registry`). `roomNumbers` returns consecutive numbers for lit rooms only.
- `houseLegend` checks (in `autopsyRender.test.ts`, with `renderHouseLegend`): an `<ol class="house-legend">` with one entry per lit room, in the form `● <number> <Room> · <topic>`, and the same numbers as the SVG. Evidence appears as `label: value`. With 5 evidence items, only 3 are shown, then `+2 more, see chronology`. The last line is `○ Nothing found in: <rooms>` and is absent when all five rooms are lit. No organ name.
- `m3Fixtures.test.ts`: the possessed fixture passes `isVerdict` and has the `script`, `location`, `network access`, `training cutoff` and `first published` evidence with the exact values and sources in Requirement 12. The clock signal has organ `clock` and strength `weak`. The snooper fixture is BLOCK / POSSESSED with one `eye.secret_access` signal and the exact evidence. Both have `demo: true`, a headline of at most 80 characters and 1 to 3 reasons.
- `autopsyRender.test.ts`: render the healthy fixture, and assert there is no `svg`, the 5.3 text is present, and no chronology. Render possessed: the SVG, the legend, the timeline "model memory ▸ package birth" with "2024-06" and "2026-11-24T08:15:00.000Z", and the chronology exist. Render ghost: the 5.3 text and no timeline. Render snooper: only the bedroom is lit. For all four fixtures and a synthetic Verdict with markup in its strings, `root.querySelectorAll("[style]")` is empty, there is no `<style>` element in the root, and no `<img>` or `<script>` element is created from the strings.
- `safeRendering.test.ts` (smoke, reads source files): none of `houseView.ts`, `timelineView.ts`, `chronology.ts`, `autopsyView.ts`, `houseSvg.ts` and `render.ts` contains `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `setAttribute("style"` or `.style.`. `styles.css` has `font: inherit` inside a `button` rule, defines every class name used by `houseSvg.ts`, and contains no `animation`, `transition` or `@keyframes`. `houseSvg.ts` contains no `<animate`. The class names used by `render.ts` for the legend are also defined in `styles.css`.

PBT is not used for CSS or for exact fixture contents. Those use example and smoke tests.

### Milestone 4 tests

Tools and rules are the same as above. No test uses the real network: `handleCheck` gets a stub `check`, and the page tests stub `globalThis.fetch`. Page tests start with `// @vitest-environment happy-dom`. Online page tests set the flag with `vi.stubEnv("VITE_PHANTOM_ONLINE", "1")`, call `vi.resetModules()` and import `../src/main` again, because the flag is read when the module loads. Timeout tests use `vi.useFakeTimers()`.

Property tests (at least 100 runs, tag comment on each):

1. `api/_lib/handleCheck.property.test.ts`
   - Tag: `Feature: s8-autopsy-page, Property 5: The handler never invents an ALLOW`.
   - Arbitraries: `fc.anything()` and `fc.jsonValue()` for the body, plus objects with `ecosystem` and `name` drawn from valid and invalid values, any method string or `undefined`. The stub `check` returns a fixed non-ALLOW Verdict in one run set and a fixed ALLOW Verdict in another, and also throws in a third. Assert: no throw; if `body.action === "ALLOW"` then `body` is the stub's Verdict (same object); if `status !== 200` then `"action" in body` is false.
2. `apps/web/test/onlineMode.property.test.ts`
   - Tag: `Feature: s8-autopsy-page, Property 6: The page shows ALLOW only for a valid ALLOW Verdict`.
   - Stub `fetch` to return a response-like object with an arbitrary status (`fc.integer({ min: 100, max: 599 })`) and a body drawn from `fc.jsonValue()`, valid Verdicts from `verdictArb.ts` with any action, and Verdict-like objects with one field broken. Also cover a rejected `fetch` and a body that is not JSON. Oracle: the ALLOW action word element of the card exists only if the status is 200 and `isVerdict(body)` is true and `body.action === "ALLOW"`. The oracle reads the action word element, not the whole text, because a headline may contain the letters "ALLOW".

Unit tests (examples):

- `api/_lib/handleCheck.test.ts`:
  - Method: `GET`, `PUT` and `undefined` give 405 and `check` is not called. `POST` is accepted.
  - 400 for each invalid field, one test each: body `undefined`, `null`, a string, an array; `ecosystem` missing, `"cargo"`, a number; `name` missing, `""`, a number, an array; a name of 214 characters is accepted, a name of 215 characters gives 400; a name of spaces (`"   "`) gives 400 because `normalize` returns an empty string, and `check` is not called. The 400 body does not contain the input.
  - `deps` is `{ check, normalize }`: the tests pass `normalize` from `@phantom/core/normalize` (allowed under Node) and a stub `check`.
  - Success: `check` is called once with the normalized ref (`normalizedName` from `normalize`, `source` `"web"`, `name` as received, no `version`) and a context with `offline` false, `timeoutMs` 4000, a `now` that is a `Date`, and no `fixturesDir`. The response is 200 with the stub's Verdict, unchanged (same object).
  - A `pypi` body is accepted and normalized with the pypi rules (`Foo_Bar` gives `foo-bar`).
  - `check` throws an `Error` with a message and a stack: the response is 500 with `{ error: "Check failed" }`, and the body text contains neither the message nor the word `stack`. The same for a rejected promise and a thrown non-Error value.
  - Property 5 above.
- `api/_lib/apiSafety.test.ts` (smoke, reads the files in `api/`): no `console.` call, no `process.env` read, no import of `node:fs`, `node:child_process` or `node:http`; no value import from `@phantom/core` or `@phantom/core/normalize` in `api/`, except `api/_lib/engine/entry.ts`; `api/check.ts` sets `Content-Type`, `Cache-Control` and `X-Content-Type-Options`; `vercel.json` has the `installCommand` `pnpm install --frozen-lockfile && node scripts/build-engine.mjs`, the `functions` entry with `includeFiles` `{data,grimoire,api/_lib/engine/dist}/**` and `maxDuration` 20, and still has its `Content-Security-Policy` header; `scripts/build-engine.mjs` writes to `api/_lib/engine/dist/engine.mjs`.
- `api/_lib/engine/engine.test.ts` (bundle test, task 9.18): runs `scripts/build-engine.mjs`, then runs the bundle in a separate `node` process (`child_process`, no `tsx`, no Vitest). In that process, `check` in demo offline mode on `demo-ghost-lib` with `fixturesDir` set to `demo/fixtures` returns BLOCK GHOST, and `new URL("../../../../grimoire/grimoire.json", <bundle URL>)` resolves to `grimoire/grimoire.json` at the repository root and that file exists. No network call.
- `apps/web/test/onlineClient.test.ts`: `isOnlineMode("1")` is true and `isOnlineMode` of `undefined`, `""`, `"0"`, `"true"`, `1` and `" 1"` is false. `fetchVerdict` sends one `POST` to `/api/check` with `Content-Type: application/json` and the body `{"ecosystem":"npm","name":"<name>"}`, and returns the Verdict for a valid 200. It throws for: `fetch` rejecting, status 400, 500 and 204, a 200 with invalid JSON, a 200 with `{}`, a 200 with an unknown `action`, a 200 with `signals` not an array.
- `apps/web/test/onlineMode.test.ts` (flag set to `"1"`):
  - A submit makes exactly one `fetch` call: method `POST`, URL `/api/check` (relative, same origin), the JSON body of criterion 10.1, and an `AbortSignal`.
  - While the stub `fetch` is pending, the status region shows "Summoning…" and no verdict.
  - A valid BLOCK / POSSESSED response renders the card, the seam badge and the house, like the demo path. A valid ALLOW response renders the ALLOW card.
  - Errors: `fetch` rejects; status 500; status 400; status 200 with an invalid body. Each shows the `error` state with a Retry button, no ALLOW and no `fill-ectoplasm`. Retry sends a second `fetch`.
  - Timeout: with fake timers and a `fetch` stub that rejects when its signal aborts, advancing 15 s gives the `error` state.
  - Stale response: submit A, submit B before A answers, then resolve A late. The page shows B.
  - Example buttons: clicking each of the three makes zero `fetch` calls and shows the demo verdict. Clicking the suggestion on an online ghost verdict sends one online request. Clicking it on a demo verdict makes zero `fetch` calls.
- Demo isolation (also in `onlineMode.test.ts`): with the flag unset, `"0"` and `"true"`, a typed name makes zero `fetch` calls. The existing `demoMode.test.ts` (Property 1) is not edited and still passes with the flag unset.

PBT is not used for the 405 and 400 rules beyond Property 5: they are listed examples.
