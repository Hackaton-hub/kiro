import type { AutopsyView } from "./autopsyView";
import type { ChronologyEntry } from "./chronology";
import type { HouseView } from "./houseView";
import { buildHouseSvg, roomNumbers } from "./houseSvg";
import type { SeamBadgeView } from "./seamBadges";
import type { TimelineView } from "./timelineView";
import type { ColorToken, VerdictView } from "./verdictView";

export type PageState =
  | { kind: "empty" }
  | { kind: "loading" }
  | { kind: "unknown"; name: string }
  | { kind: "error"; message: string }
  | { kind: "verdict"; view: VerdictView; autopsy?: AutopsyView; seams?: SeamBadgeView[] };

export interface Handlers {
  onSubmit(name: string): void;
  onExample(name: string): void;
  onSuggestion(name: string): void;
  onRetry(): void;
}

export const EXAMPLES = ["demo-healthy-lib", "react-codeshift", "demo-possessed-lib"] as const;

// Every text goes through textContent so verdict strings can never inject markup.
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", label, className);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

interface Page {
  status: HTMLElement;
  // Updated on every render call so listeners always use the latest handlers.
  handlers: Handlers;
}

const pages = new WeakMap<HTMLElement, Page>();

function renderForm(page: Page): HTMLElement {
  const form = el("form", undefined, "summon");
  const label = el("label", "Summon a package");
  label.htmlFor = "package-name";
  const input = el("input", undefined, "mono");
  input.id = "package-name";
  input.name = "package";
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  const submit = el("button", "Summon", "fill-pumpkin");
  submit.type = "submit";
  form.append(label, input, submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    page.handlers.onSubmit(input.value);
  });
  return form;
}

function renderExamples(page: Page): HTMLElement {
  const wrap = el("div", undefined, "examples");
  for (const name of EXAMPLES) {
    wrap.append(button(name, "fill-pumpkin mono", () => page.handlers.onExample(name)));
  }
  return wrap;
}

function renderCard(view: VerdictView, page: Page): HTMLElement {
  const card = el("article", undefined, "card");
  const head = el("div", undefined, "card-head");
  head.append(
    el("span", `${view.icon} ${view.actionWord}`, `badge fill-${view.actionColor}`),
    el("span", view.diagnosisTag, `tag fill-${view.diagnosisColor}`),
  );
  const reasons = el("ul", undefined, "reasons");
  for (const reason of view.reasons) reasons.append(el("li", reason));
  card.append(
    head,
    el("p", `${view.packageName} (${view.ecosystem})`, "mono"),
    el("h2", view.headline, `text-${view.actionColor}`),
    reasons,
  );
  if (view.suggestionText !== undefined && view.suggestionName !== undefined) {
    const name = view.suggestionName;
    card.append(
      button(view.suggestionText, "fill-pumpkin suggestion", () => page.handlers.onSuggestion(name)),
    );
  }
  return card;
}

function timelineEnd(word: string, value: string | undefined): HTMLElement {
  const end = el("div", undefined, "timeline-end");
  end.append(
    el("span", word, "timeline-word"),
    " ",
    el("span", value ?? "unknown", "mono"),
  );
  return end;
}

// Words, a separator and values: meaning never depends on color or layout.
export function renderTimeline(t: TimelineView): HTMLElement {
  const figure = el("figure", undefined, "timeline");
  const arrow = el("span", "▸");
  arrow.setAttribute("aria-hidden", "true");
  figure.append(
    el("figcaption", "model memory ▸ package birth"),
    timelineEnd("training cutoff", t.cutoff),
    arrow,
    timelineEnd("first published", t.firstPublished),
  );
  return figure;
}

// Dates and findings as plain text lines; the mono span keeps the li text unchanged.
export function renderChronology(entries: ChronologyEntry[]): HTMLElement {
  const section = el("section", undefined, "chronology");
  const list = el("ol");
  for (const entry of entries) {
    const item = el("li");
    item.append(`${entry.where}: ${entry.label} = `, el("span", entry.value, "mono"));
    list.append(item);
  }
  section.append(el("h3", "Chronology"), list);
  return section;
}

const LEGEND_MAX_EVIDENCE = 3;

// Evidence text lives here, not in the SVG, so long values wrap with normal CSS.
export function renderHouseLegend(house: HouseView, color: ColorToken): HTMLOListElement {
  const list = el("ol", undefined, `house-legend house-${color}`);
  const numbers = roomNumbers(house);
  const dark: string[] = [];
  for (const room of house.rooms) {
    const n = numbers.get(room.room);
    if (!room.lit || n === undefined) {
      dark.push(room.roomName);
      continue;
    }
    const item = el("li", undefined, "legend-item");
    const head = el("p", undefined, "legend-head");
    head.append(el("span", "●", "legend-mark"), ` ${n} ${room.roomName} · ${room.topic}`);
    const evidence = el("ul", undefined, "legend-evidence");
    if (room.evidence.length === 0) {
      evidence.append(el("li", "No evidence recorded"));
    } else {
      for (const e of room.evidence.slice(0, LEGEND_MAX_EVIDENCE)) {
        evidence.append(el("li", `${e.label}: ${e.value}`));
      }
      const hidden = room.evidence.length - LEGEND_MAX_EVIDENCE;
      if (hidden > 0) evidence.append(el("li", `+${hidden} more, see chronology`, "legend-more"));
    }
    item.append(head, evidence);
    list.append(item);
  }
  if (dark.length > 0) {
    list.append(el("li", `○ Nothing found in: ${dark.join(", ")}`, "legend-dark"));
  }
  return list;
}

// Plain text list, no inline style: color and layout come from styles.css.
export function renderSeamBadges(badges: SeamBadgeView[]): HTMLElement | undefined {
  if (badges.length === 0) return undefined;
  const list = el("ul", undefined, "seam-badges");
  for (const badge of badges) list.append(el("li", badge.text, "seam-badge"));
  return list;
}

// Nodes placed after the card: house (or the no-finding text), timeline, chronology.
export function renderAutopsy(view: VerdictView, autopsy: AutopsyView): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  if (autopsy.failed) {
    nodes.push(el("p", "Autopsy details are unavailable for this verdict.", "autopsy-failed"));
    return nodes;
  }
  if (autopsy.house) {
    const section = el("section", undefined, "house-section");
    const layout = el("div", undefined, "house-layout");
    layout.append(
      buildHouseSvg(autopsy.house, { packageName: view.packageName, color: view.actionColor }),
      renderHouseLegend(autopsy.house, view.actionColor),
    );
    // An ALLOW verdict can still carry findings (e.g. network code in an HTTP library).
    // Say so neutrally instead of "misbehaves", which would contradict the card.
    if (view.actionWord === "ALLOW") {
      section.append(
        el("h3", "What the code analysis noticed"),
        el("p", "None of this blocked the package.", "house-note"),
        layout,
      );
    } else {
      section.append(el("h3", "Where it misbehaves"), layout);
    }
    nodes.push(section);
  } else {
    nodes.push(el("p", "No static-analysis finding is available for this package."));
  }
  if (autopsy.timeline) nodes.push(renderTimeline(autopsy.timeline));
  if (autopsy.chronology.length > 0) nodes.push(renderChronology(autopsy.chronology));
  return nodes;
}

function stateContent(state: PageState, page: Page): HTMLElement {
  switch (state.kind) {
    case "empty":
      return el("p", "Pick an example below, or type a package name.");
    case "loading":
      return el("p", "Summoning…");
    case "unknown":
      return el("p", "No demo autopsy for this package");
    case "error": {
      const alert = el("div", undefined, "error");
      alert.setAttribute("role", "alert");
      alert.append(
        el("p", state.message),
        button("Retry", "fill-pumpkin", () => page.handlers.onRetry()),
      );
      return alert;
    }
    case "verdict":
    {
      const card = renderCard(state.view, page);
      const badges = renderSeamBadges(state.seams ?? []);
      if (!badges && !state.autopsy) return card;
      const wrap = el("div", undefined, "verdict-wrap");
      wrap.append(card);
      if (badges) wrap.append(badges);
      if (state.autopsy) wrap.append(...renderAutopsy(state.view, state.autopsy));
      return wrap;
    }
  }
}

function buildPage(root: HTMLElement, handlers: Handlers): Page {
  const status = el("section", undefined, "state");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const page: Page = { status, handlers };
  const main = el("main");
  main.append(el("h1", "Phantom Imports"), renderForm(page), renderExamples(page), status);
  root.replaceChildren(main);
  pages.set(root, page);
  return page;
}

// The only module that touches the DOM. The skeleton is built once, so the
// input keeps its value and focus and the live region exists before it changes.
// Later calls only replace the content of the status section.
export function render(root: HTMLElement, state: PageState, handlers: Handlers): void {
  const page = pages.get(root) ?? buildPage(root, handlers);
  page.handlers = handlers;
  page.status.replaceChildren(stateContent(state, page));
}
