# Requirements Document

## Introduction

The autopsy page is a static Vite + TypeScript page in `apps/web` (no framework). It shows one `Verdict` for one package so a judge understands the result in 30 seconds: one verdict, one reason, one fix. The page only displays a `Verdict` produced elsewhere. It never recomputes a verdict and never calls a provider.

Delivery is phased. Milestone 1 (first night) delivers only the verdict card for three example packages, read from three hand-written Verdict files. Milestone 2 adds the seam badges, name normalization in the lookup and self-hosted fonts. The haunted house and the timeline come in milestone 3. Online mode comes in milestone 4, with one serverless function that runs the engine and a page that can call it.

## Glossary

- **Autopsy_Page**: The web page in `apps/web`.
- **Verdict**: The type imported from `@phantom/core` (`packages/core/src/types.ts`). It is never redefined in `apps/web`.
- **Demo_Mode**: Mode where the Autopsy_Page reads Verdicts from `demo/verdicts/<ecosystem>__<name>.json` and makes no outgoing network call.
- **Online_Mode**: Mode where the Autopsy_Page sends `POST /api/check` with `{ ecosystem, name }` and receives a Verdict. It is enabled only when the build sets `import.meta.env.VITE_PHANTOM_ONLINE` to exactly `"1"`. Every other build (flag unset, `"0"`, `"true"`, ...) is Demo_Mode.
- **Check_Endpoint**: The Vercel Node function `api/check.ts` at the repository root. It is a thin adapter over `handleCheck` in `api/_lib/handleCheck.ts`, which receives `check` and `normalize` from the Engine_Bundle.
- **Handler**: The pure function `handleCheck(method, body, deps)` that returns `{ status, body }`. `deps` is `{ check, normalize }`, required and with no default value, so tests inject a stub `check` and use no network.
- **Engine_Bundle**: The single file `api/_lib/engine/dist/engine.mjs`, built by `scripts/build-engine.mjs` from `api/_lib/engine/entry.ts`. It contains `check` and `normalize` from `@phantom/core` as plain JavaScript that Node runs without a TypeScript loader.
- **Verdict_Card**: The block showing the action word, icon, color, headline, reasons and suggestion.
- **Seam_Badge**: A "stitch" badge for one `Seam` of the Verdict, showing the display name of its organ and its two `worlds`, for example `Eye · static code analysis × package install scripts`. The only place organ names appear.
- **Organ_Display_Name**: The fixed display name of an organ in a Seam_Badge: registry → Registry, osv → OSV, name → Name, grimoire → Grimoire, ledger → Ledger, clock → Clock, medium → Medium, eye → Eye.
- **Haunted_House**: A static SVG floor plan of the house seen from above, in a moonlit garden, as wide as the page. It always draws five rooms, one per `eye.*` signal id: entrance (with the front door), attic, bedroom, study and cellar, each with its name, its topic and simple furniture. A room is lit when its signal is present in the Verdict and dark otherwise.
- **House_Legend**: An HTML ordered list (`<ol class="house-legend">`) shown beside the Haunted_House. It carries the Evidence text that does not fit in the drawing.
- **Timeline**: The "model memory ▸ package birth" display built from the "training cutoff" and "first published" evidence of the `clock.born_after_cutoff` signal.
- **Text_Chronology**: An accessible text list repeating the information of the Haunted_House and the Timeline.
- **Example_Button**: One of three buttons: `demo-healthy-lib`, `react-codeshift`, `demo-possessed-lib` (all npm). `react-codeshift` replaced `demo-ghost-lib` on 2026-12-02: with the real engine, it is the ghost that carries a suggestion (see the note under Requirement 1).
- **Night**, **Mist**, **Pumpkin**, **Ectoplasm**, **Candle**, **Blood**: Palette colors defined in the design-theme steering.

## Requirements

### Requirement 1: Demo verdict fixtures (Milestone 1)

**User Story:** As a judge, I want three ready-made examples, so that I can see ALLOW, GHOST and POSSESSED results without setup.

#### Acceptance Criteria

1. THE Demo_Mode SHALL provide the files `demo/verdicts/npm__demo-healthy-lib.json`, `demo/verdicts/npm__demo-ghost-lib.json` and `demo/verdicts/npm__demo-possessed-lib.json`.
2. THE healthy file SHALL contain a Verdict with action ALLOW and diagnosis LIVING.
3. THE ghost file SHALL contain a Verdict with action BLOCK, diagnosis GHOST and one `registry.not_found` signal. (Until 2026-12-02 it also required a suggestion named `demo-healthy-lib`; see the note below and criterion 1.8.)
4. THE possessed file SHALL contain a Verdict with action BLOCK, diagnosis POSSESSED, one `eye.install_script` signal and one `eye.network` signal.
5. THE possessed file SHALL give each `eye.*` signal at least one Evidence item that names the analysed file and line.
6. THE three files SHALL conform to the Verdict type, including `contractVersion` and `demo` set to true.
7. FOR ALL three files, THE Verdict SHALL contain a headline of at most 80 characters, 1 to 3 reasons when the action is not ALLOW, and 0 to 3 reasons when it is ALLOW.
8. (2026-12-02) THE Demo_Mode SHALL also provide `demo/verdicts/npm__react-codeshift.json` (BLOCK, GHOST, `registry.not_found`, `name.lookalike` and a suggestion named `jscodeshift`) and `demo/verdicts/npm__jscodeshift.json` (ALLOW, LIVING), so the suggestion of the ghost example leads to a verdict.

Note (2026-12-02): every file in `demo/verdicts/` is now generated by the real engine with `pnpm demo:build` (offline, from `demo/fixtures/`, `now` = 2026-11-30), not written by hand. Criterion 1.3 no longer holds as first written: the Name organ does not find `demo-ghost-lib` close to `demo-healthy-lib`, so that file has no suggestion. The suggestion criteria (3.4, 3.5) are now met by `react-codeshift` (criterion 1.8). Action and diagnosis of the original files are unchanged.

### Requirement 2: Summon a package (Milestone 1)

**User Story:** As a visitor, I want to pick an example or type a package, so that I can see its autopsy.

#### Acceptance Criteria

1. THE Autopsy_Page SHALL display a "Summon a package" text input and three Example_Buttons.
2. WHEN a visitor activates an Example_Button, THE Autopsy_Page SHALL load the matching Verdict file and display the Verdict_Card.
3. (Milestone 1) WHEN a visitor submits a package name in Demo_Mode, THE Autopsy_Page SHALL compare the name as typed, unchanged, to the three demo Verdicts, and IF it matches none, THEN THE Autopsy_Page SHALL display the "No demo autopsy for this package" state.
4. THE Autopsy_Page SHALL support keyboard activation of the input and every Example_Button.
5. (Milestone 2) WHEN a visitor submits a package name in Demo_Mode, THE Autopsy_Page SHALL compute `normalize("npm", name)` with `normalize` from `@phantom/core` (subpath `@phantom/core/normalize`, see 9.6) and look up the key `npm__<normalized name>`. This replaces the as-typed comparison of criterion 2.3, so `Demo-Ghost-Lib` and `  demo-ghost-lib  ` both find `demo-ghost-lib`.
6. (Milestone 1 and 2) THE Autopsy_Page SHALL define no normalization function of its own.
7. (Milestone 2) IF `normalize("npm", name)` returns an empty string, THEN THE Autopsy_Page SHALL display the "No demo autopsy for this package" state and SHALL NOT look up any key.

### Requirement 3: Verdict card (Milestone 1)

**User Story:** As a developer, I want the verdict, the reason and the fix in one card, so that I know what to do in seconds.

#### Acceptance Criteria

1. THE Verdict_Card SHALL display the action word (ALLOW, REVIEW or BLOCK), the matching icon (✓, ⚠ or ✗) and the matching color, together with the headline.
2. THE Verdict_Card SHALL display the diagnosis in a tag that uses the diagnosis color.
3. THE Verdict_Card SHALL display the reasons after the headline, strongest first.
4. WHERE the Verdict contains a suggestion, THE Verdict_Card SHALL display "Did you mean <name>?" as a clickable element after the reasons.
5. WHEN a visitor activates the suggestion, THE Autopsy_Page SHALL load the Verdict of the suggested package.
6. THE Verdict_Card SHALL use Night as text color on every colored fill.
7. (Milestone 2) THE Autopsy_Page SHALL use Inter (weights 400 and 700) for text, JetBrains Mono (weight 400) for package names, values and commands, and Creepster (weight 400) only for the `h1` title, which is 32px or larger.
8. (Milestone 2) THE Autopsy_Page SHALL load Inter, JetBrains Mono and Creepster from the npm packages `@fontsource/inter`, `@fontsource/jetbrains-mono` and `@fontsource/creepster`, imported in `apps/web/src/main.ts`, so the build copies the font files into `dist`. THE Autopsy_Page SHALL NOT request any font from another origin (CSP `font-src 'self'`), and the build SHALL NOT inline any font as a `data:` URL, which the same CSP blocks.
9. THE Autopsy_Page SHALL keep a contrast ratio of at least 4.5:1 between text and its background.
10. WHILE colors are not available, THE Verdict_Card SHALL still show the action word and icon.
11. THE Verdict_Card SHALL show no organ name in its headline, reasons or suggestion.
12. (Milestone 1) THE Autopsy_Page SHALL use system fallback fonts and SHALL NOT load any font from a CDN.
13. (Milestone 2) THE Autopsy_Page SHALL keep the system font stacks as fallback after each self-hosted font, so text stays readable while a font file loads or if it fails to load.

### Requirement 4: Seam badges (Milestone 2)

**User Story:** As a judge, I want to see which parts the verdict is stitched from, so that I understand the engine.

#### Acceptance Criteria

1. THE Autopsy_Page SHALL display one Seam_Badge per `Seam` of the Verdict, in Verdict order, below the Verdict_Card.
2. EACH Seam_Badge SHALL show the Organ_Display_Name of the `Seam` organ, then the two `worlds` values separated by " × ", in the form `<Organ> · <world 1> × <world 2>`, for example `Eye · static code analysis × package install scripts`.
3. THE Autopsy_Page SHALL show organ names only inside Seam_Badges.
4. IF the Verdict has no `Seam`, THEN THE Autopsy_Page SHALL display no Seam_Badge and no empty container for them.
5. THE Seam_Badge SHALL look like a stitch: a dashed border and no colored fill, with Mist text on Night.
6. THE Seam_Badge SHALL be built with `textContent` only. Markup in a `worlds` value SHALL stay text.
7. THE Seam_Badge SHALL get its appearance from CSS classes only, with no `style` attribute (Requirement 13.3).
8. THE Seam_Badge SHALL NOT rely on color alone: the organ name and both worlds are text.

### Requirement 5: Haunted house (Milestone 3)

**User Story:** As a judge, I want to see where the package misbehaves, so that the finding feels concrete.

#### Acceptance Criteria

1. THE Haunted_House SHALL always draw five rooms, mapped as follows: `eye.install_script` to entrance, `eye.network` to attic, `eye.secret_access` to bedroom, `eye.obfuscation` to cellar, `eye.unexpected_binary` to study.
2. WHEN the Verdict contains the signal of a room, THE Haunted_House SHALL light that room: its floor glows with the verdict color (halo and light gradient), its outline is thick and in the verdict color, and it shows a number badge. The numbers are 1, 2, ... in room order (entrance, attic, bedroom, cellar, study), counting only lit rooms. THE House_Legend SHALL list that room under the same number, with the label and value of the Evidence items of that signal.
3. IF the Verdict contains no `eye.*` signal, THEN THE Autopsy_Page SHALL display a text stating that no static-analysis finding is available, and no room.
4. THE Haunted_House SHALL be an SVG generated from the Verdict. Its only motion SHALL be a one-time light-on effect when the verdict appears: lit rooms fade in one after the other, then flicker gently at most twice, all within 5 seconds, with no infinite loop and no more than one change per second. WHEN the visitor asks for reduced motion (`prefers-reduced-motion: reduce`), THE Haunted_House SHALL show the final state with no motion.
5. THE Haunted_House SHALL provide a text alternative for each room: a `<title>` inside the room element, and one sentence per room in the SVG `<desc>`.
6. WHEN the Verdict contains no signal for a room, THE Haunted_House SHALL keep that room dark: dim floor, thin Mist outline, faded name and the marker "○". THE Haunted_House SHALL NOT draw the text "Nothing found". THE House_Legend SHALL end with one line "○ Nothing found in: <rooms>" that names the dark rooms, and SHALL omit that line when no room is dark.
7. THE Haunted_House SVG SHALL have `role="img"`, a `<title>` and a `<desc>`.
8. THE Haunted_House and the House_Legend SHALL NOT rely on color alone. A lit room SHALL show its number and a thick outline in the SVG, and the marker "●" with the same number in the House_Legend. A dark room SHALL show the marker "○" and a thin outline in the SVG, and the marker "○" in the House_Legend.
9. THE Haunted_House, the House_Legend, the Timeline and the Text_Chronology SHALL describe findings in plain words ("install script", "network call", "secret file access", "obfuscated code", "unexpected binary") and SHALL show no organ name.
10. (2026-12-02) WHEN the Verdict action is ALLOW and the Haunted_House is shown, THE house section SHALL use the heading "What the code analysis noticed" followed by the sentence "None of this blocked the package.", and SHALL NOT use "Where it misbehaves". For REVIEW and BLOCK, the heading stays "Where it misbehaves". Reason: online, a healthy HTTP library (express) is ALLOW with `eye.network`, and "Where it misbehaves" under "safe to install" contradicted the card.
10. IF a lit room has more than 3 Evidence items, THEN THE House_Legend SHALL show the first 3 as "label: value", then "+N more, see chronology" where N is the number of items not shown, and THE Text_Chronology SHALL still list every Evidence item (see 6.3).
11. THE Haunted_House SHALL draw, as decoration marked `aria-hidden`, a garden around the plan (moonlight, fence, path, graves, dead trees, pumpkins, mist), the outer walls with the front door and inner door gaps, and furniture in each room, using palette colors only. Room names and topics come from code, never from the Verdict.
12. THE Haunted_House SHALL place the rooms on the plan as defined in design.md: bedroom and attic at the back, study, entrance and cellar at the front, the front door opening from the entrance onto the garden path.
13. THE Haunted_House SHALL take the full width of the page, and THE House_Legend SHALL sit below it as one card per lit room, the cards wrapping on a narrow screen.

### Requirement 6: Timeline and text chronology (Milestone 3)

**User Story:** As a visitor using a screen reader, I want the same information as text, so that I miss nothing.

#### Acceptance Criteria

1. WHERE the Verdict contains `clock.born_after_cutoff` evidence, THE Timeline SHALL show "model memory ▸ package birth" with the "training cutoff" date at the left end and the "first published" date at the right end, both taken from that evidence.
2. IF the Verdict contains no `clock.*` signal, THEN THE Autopsy_Page SHALL omit the Timeline.
3. THE Text_Chronology SHALL list, in order, every Timeline date and every Haunted_House finding of the Verdict: first "training cutoff", then "first published", then the lit rooms in the order entrance, attic, bedroom, cellar, study, each with the label and value of its Evidence items.
4. FOR ALL Verdicts, THE Text_Chronology SHALL contain every Evidence value shown in the Haunted_House and the Timeline.
5. IF the Verdict has no Timeline and no lit room, THEN THE Autopsy_Page SHALL omit the Text_Chronology.
6. THE Timeline SHALL name both of its ends with words, so it does not rely on position or color. IF one of the two dates is missing from the evidence, THEN THE Timeline SHALL show "unknown" for that end.

### Requirement 7: Page states and fail-safe (Milestone 1)

**User Story:** As a visitor, I want clear feedback, so that I never mistake a missing result for a safe one.

#### Acceptance Criteria

1. WHILE a Verdict is loading, THE Autopsy_Page SHALL display a loading message.
2. WHILE no package has been summoned, THE Autopsy_Page SHALL display an empty state inviting the visitor to pick an example.
3. IF the Verdict file for a submitted name does not exist in Demo_Mode, THEN THE Autopsy_Page SHALL display "No demo autopsy for this package" and the three Example_Buttons.
4. IF loading fails or the data is not a valid Verdict, THEN THE Autopsy_Page SHALL display an error message with a retry button.
5. IF no Verdict is available, THEN THE Autopsy_Page SHALL NOT display ALLOW, a LIVING tag or a green color.

### Requirement 8: Demo mode isolation (Milestone 1)

**User Story:** As a maintainer, I want demo mode to stay offline, so that the demo works anywhere and is safe.

In Demo_Mode, the Verdicts are included in the build and are not read by request.

#### Acceptance Criteria

1. WHILE Demo_Mode is active, THE Autopsy_Page SHALL call fetch zero times.
2. FOR ALL package names generated by fast-check, THE Autopsy_Page in Demo_Mode SHALL never call fetch (invariant I6).

### Requirement 9: Single source of truth

**User Story:** As a maintainer, I want the page to only display results, so that the engine stays in one place.

#### Acceptance Criteria

1. THE Autopsy_Page SHALL import the Verdict type from `@phantom/core`.
2. THE Autopsy_Page SHALL display the action, diagnosis, reasons and suggestion exactly as stored in the Verdict.
3. THE Autopsy_Page SHALL install, import or execute no analysed package.
4. THE Autopsy_Page SHALL call no signal provider.
5. (Milestone 2) THE Autopsy_Page SHALL import `normalize` from `@phantom/core` and SHALL use it for every Demo_Mode lookup. The runtime import SHALL be the package's own module, not a copy.
6. (Milestone 2) THE Autopsy_Page SHALL make value imports from `@phantom/core` only through the subpath export `@phantom/core/normalize`, never through the package entry point. Reason: the entry point also re-exports providers and the seance, which import Node modules (`node:fs`, `node:path`, `node:zlib`) that cannot be bundled for the browser. Type-only imports from the entry point stay allowed.

### Requirement 10: Online mode (Milestone 4)

**User Story:** As a visitor, I want to check any package, so that I am not limited to the examples.

#### Acceptance Criteria

1. WHERE Online_Mode is enabled, WHEN a visitor submits a typed package name, THE Autopsy_Page SHALL send exactly one same-origin `POST /api/check` with the JSON body `{ "ecosystem": "npm", "name": <name as typed> }`.
2. WHERE Online_Mode is enabled, WHEN the response has status 200 and a body that is a valid Verdict, THE Autopsy_Page SHALL display it with the same components as Demo_Mode (Verdict_Card, Seam_Badges, Haunted_House, Timeline, Text_Chronology).
3. IF the `/api/check` request fails, times out, returns a status other than 200 or returns an invalid body, THEN THE Autopsy_Page SHALL display the existing error state with its Retry button, and SHALL NOT display ALLOW, a LIVING tag or a green color.
4. A valid Verdict for criterion 10.2 SHALL have `action` in ALLOW, REVIEW, BLOCK, `diagnosis` in LIVING, GHOST, POSSESSED, CURSED, FOG, a string `headline`, and `reasons`, `signals` and `seams` as arrays, as checked by the existing `isVerdict` guard.
5. WHILE the request is in flight, THE Autopsy_Page SHALL display the loading state with the message "Summoning…".
6. IF the request has not completed 15 seconds after it started, THEN THE Autopsy_Page SHALL abort it and display the error state of criterion 10.3.
7. WHEN a visitor starts a new submission while a request is in flight, THE Autopsy_Page SHALL abort the earlier request, and a late response of the earlier request SHALL NOT change the page.
8. WHERE Online_Mode is enabled, WHEN a visitor activates an Example_Button, THE Autopsy_Page SHALL load the demo Verdict and call fetch zero times.
9. WHERE Online_Mode is enabled, WHEN a visitor activates the suggestion or Retry, THE Autopsy_Page SHALL use the same source (online or demo) as the submission that produced the displayed state.
10. WHERE Online_Mode is not enabled, THE Autopsy_Page SHALL behave exactly as in milestones 1 to 3 and Requirement 8 SHALL hold unchanged.
11. FOR ALL responses (any status, any body), THE Autopsy_Page SHALL display the ALLOW action only when the status is 200 and the body is a valid Verdict whose action is ALLOW.
12. THE Autopsy_Page SHALL set the flag of Online_Mode at build time only. No runtime setting, query parameter or stored value SHALL enable it.

### Requirement 11: Delivery phasing

**User Story:** As a team member, I want a strict build order, so that a working card exists first.

#### Acceptance Criteria

1. THE first milestone SHALL deliver only Requirements 1, 2 (except 2.5), 3 (except 3.7 and 3.8, and the Seam_Badge and house content), 7, 8 and 9 (except 9.5 and 9.6).
2. THE second milestone SHALL deliver Requirement 4, criteria 2.5 and 2.7, criteria 3.7, 3.8 and 3.13, and criteria 9.5 and 9.6.
3. THE third milestone SHALL deliver Requirements 5, 6, 12 and 13.
4. THE fourth milestone SHALL deliver Requirements 10 and 14.

### Requirement 12: Demo verdict fixtures for the haunted house (Milestone 3)

**User Story:** As a judge, I want demo verdicts that look like real output of the engine, so that the house and the timeline show true data.

#### Acceptance Criteria

1. THE possessed file SHALL keep action BLOCK and diagnosis POSSESSED, and SHALL contain `eye.install_script` evidence aligned with the Eye output: label "script" with value "node scripts/postinstall.js", and label "location" with value "package.json:7", both with source `package.json` (relative to the analysed package, as the Eye writes it; the hand-written file used `demo/fixtures/eye/demo-possessed-lib/package.json`).
2. THE possessed file SHALL contain `eye.network` evidence with label "network access", value "scripts/postinstall.js:7" and source `scripts/postinstall.js`.
3. THE possessed file SHALL contain one `clock.born_after_cutoff` signal (organ `clock`, strength `weak`) shaped like the output of `packages/core/src/providers/clock.ts`, with two Evidence items: label "training cutoff" with value "2024-06" and source equal to the `source` of the `openai/gpt-oss-120b` row of `data/clock.json`; label "first published" with value "2026-11-24T08:15:00.000Z" and source `fixtures:registry/npm__demo-possessed-lib.json` (never an absolute local path).
4. THE file `demo/verdicts/npm__demo-snooper-lib.json` SHALL contain a Verdict with action BLOCK, diagnosis POSSESSED and one `eye.secret_access` signal (strength `decisive`) with Evidence label "secret access", value "index.js:5" and source `index.js` (the labels and sources the real Eye writes).
5. THE snooper file SHALL conform to the Verdict type, with `contractVersion`, `demo` set to true, a headline of at most 80 characters and 1 to 3 reasons.
6. THE Autopsy_Page SHALL NOT add an Example_Button for `demo-snooper-lib`. A visitor reaches it by typing the exact name `demo-snooper-lib`.
7. THE updated possessed file SHALL keep Requirements 1.4 and 1.5 true: it still has one `eye.install_script` signal and one `eye.network` signal, and each `eye.*` signal has at least one Evidence value that names a file and a line.

### Requirement 13: Safe rendering and style (Milestone 3)

**User Story:** As a maintainer, I want the new views to work under the strict Content-Security-Policy, so that the page stays safe and does not break in production.

The page is served with `style-src 'self'` (see `vercel.json`). Inline styles are blocked.

#### Acceptance Criteria

1. THE Haunted_House, the House_Legend, the Timeline and the Text_Chronology SHALL be built with `document.createElementNS` (SVG) or `document.createElement` (HTML), and every text SHALL be set with `textContent`.
2. THE Autopsy_Page SHALL NOT use `innerHTML`, `outerHTML` or `insertAdjacentHTML` to render any Verdict data.
3. THE rendered page SHALL contain no element with a `style` attribute and no `<style>` element, inside or outside the SVG.
4. THE appearance of the new views SHALL come only from classes defined in `apps/web/src/styles.css`, except static SVG `<defs>` (one sky gradient, one light gradient, one blur filter) referenced through `fill` and `filter` attributes. These attributes are fixed in code and never built from Verdict data.
5. THE new views SHALL use no animation loop: no SMIL `<animate*>` element, no `requestAnimationFrame` loop, no CSS animation with an infinite iteration count. The only CSS animations allowed are the one-time light-on and flicker of Requirement 5.4, and `styles.css` SHALL disable them under `prefers-reduced-motion: reduce`.
6. THE `button` rule in `styles.css` SHALL set `font: inherit`, so buttons use the page font.
7. THE new views SHALL keep text on a colored fill in Night and SHALL use only palette colors.

### Requirement 14: Check endpoint (Milestone 4)

**User Story:** As a visitor of the deployed page, I want the page to run the real engine on any package name, so that the verdict is not limited to the demo files.

#### Acceptance Criteria

1. THE Check_Endpoint SHALL be `api/check.ts`, a thin adapter that reads the request, calls the Handler and writes `{ status, body }` to the response. All decisions SHALL live in `handleCheck` in `api/_lib/handleCheck.ts`.
2. THE Handler SHALL take a required `deps` argument `{ check, normalize }` with no default value, and no file in `api/` SHALL make a value import from `@phantom/core` or `@phantom/core/normalize` (type-only imports are allowed), except `api/_lib/engine/entry.ts`, the only source of the Engine_Bundle. Tests inject `normalize` from `@phantom/core/normalize` and a stub `check`, and use no network.
3. IF the method is not POST, THEN THE Handler SHALL return status 405 with a generic message.
4. IF the body is not a JSON object, or its `ecosystem` is not `"npm"` or `"pypi"`, or its `name` is not a string of 1 to 214 characters, THEN THE Handler SHALL return status 400 with a generic message that does not repeat the input.
5. IF `normalize(ecosystem, name)` returns an empty string, THEN THE Handler SHALL return status 400 as in criterion 14.4 and SHALL NOT call `check`.
6. THE Handler SHALL build the `PackageRef` with `deps.normalize`: `name` as received, `normalizedName` from `normalize`, `source` `"web"`.
7. THE Handler SHALL call `check` with `now` set to the current time, `offline` false, `timeoutMs` 4000 and no `fixturesDir`. As a result the Medium never contacts Groq and nothing is written to disk.
8. WHEN `check` returns, THE Handler SHALL return status 200 with the Verdict unchanged as the body.
9. IF `check` throws, THEN THE Handler SHALL return status 500 with a generic message, with no stack trace and no error text.
10. THE Check_Endpoint SHALL send `Content-Type: application/json`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` on every response, including errors.
11. THE Check_Endpoint and the Handler SHALL NOT log the request body or any part of it.
12. FOR ALL request bodies, THE Handler SHALL NOT throw, and SHALL NOT return an ALLOW action that `check` did not return. Every non-200 body SHALL contain no Verdict.
13. THE Check_Endpoint SHALL install, import or execute no analysed package.
14. THE file `vercel.json` SHALL declare `"installCommand": "pnpm install --frozen-lockfile && node scripts/build-engine.mjs"` and `"functions": { "api/check.ts": { "includeFiles": "{data,grimoire,api/_lib/engine/dist}/**", "maxDuration": 20 } }`, and SHALL keep its existing headers unchanged. The CSP `connect-src 'self'` already covers `/api/check`.
15. THE Engine_Bundle SHALL be built at install time, before any Vercel build step, SHALL NOT be committed (the `dist/` folder is git-ignored), and SHALL run under Node alone, with no `tsx`, no Vitest and no TypeScript loader.
16. THE Engine_Bundle SHALL stay exactly four folders below the repository root, so that the Grimoire path `../../../../grimoire/grimoire.json` computed from `import.meta.url` resolves to `grimoire/grimoire.json` at the root. The Clock and the Grimoire SHALL find their data files from the bundle on Vercel.
17. THE Check_Endpoint SHALL load the Engine_Bundle with a dynamic import, once, and IF the bundle fails to load, THEN THE Check_Endpoint SHALL return status 500 with the generic message `Check failed`, with no error text and no path.
