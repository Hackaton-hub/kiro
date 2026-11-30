import "@fontsource/inter/400.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/creepster/400.css";
import "./styles.css";
import type { Verdict } from "@phantom/core";
import { autopsyView } from "./autopsyView";
import { lookup } from "./demoStore";
import { fetchVerdict, isOnlineMode, ONLINE_TIMEOUT_MS } from "./onlineClient";
import { render, type Handlers, type PageState } from "./render";
import { seamBadges } from "./seamBadges";
import { verdictView } from "./verdictView";

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app mount point");

type Source = "demo" | "online";

// Build-time flag, read once. No runtime setting can enable online mode.
const ONLINE = isOnlineMode(import.meta.env.VITE_PHANTOM_ONLINE);

let state: PageState = { kind: "empty" };
// Source of the submission that produced the displayed state (for suggestion and Retry).
let last: { name: string; source: Source } | undefined;
let current: AbortController | undefined;

function show(next: PageState): void {
  state = next;
  render(root as HTMLElement, state, handlers);
}

// Same state builder for demo and online, so both show the same components.
function verdictState(verdict: Verdict): PageState {
  return {
    kind: "verdict",
    view: verdictView(verdict),
    autopsy: autopsyView(verdict),
    seams: seamBadges(verdict),
  };
}

function resolve(name: string): PageState {
  const result = lookup(name);
  switch (result.kind) {
    case "found":
      return verdictState(result.verdict);
    case "unknown":
      return { kind: "unknown", name };
    case "invalid":
      return { kind: "error", message: "This autopsy data is not a valid verdict." };
  }
}

const ONLINE_ERROR = "Something went wrong while summoning this package. Please retry.";

// Synchronous and fetch-free.
function submitDemo(name: string): void {
  last = { name, source: "demo" };
  current?.abort();
  current = undefined;
  try {
    show({ kind: "loading" });
    show(resolve(name));
  } catch {
    show({ kind: "error", message: "Something went wrong while summoning this package." });
  }
}

async function submitOnline(name: string): Promise<void> {
  last = { name, source: "online" };
  current?.abort();
  const controller = new AbortController();
  current = controller;
  show({ kind: "loading" });
  const timer = setTimeout(() => controller.abort(), ONLINE_TIMEOUT_MS);
  try {
    const verdict = await fetchVerdict(name, controller.signal);
    if (current !== controller) return;
    show(verdictState(verdict));
  } catch {
    // An aborted earlier request must not touch the page.
    if (current !== controller) return;
    show({ kind: "error", message: ONLINE_ERROR });
  } finally {
    clearTimeout(timer);
    if (current === controller) current = undefined;
  }
}

function submitFrom(name: string, source: Source): void {
  if (source === "online") void submitOnline(name);
  else submitDemo(name);
}

const handlers: Handlers = {
  onSubmit: (name) => submitFrom(name, ONLINE ? "online" : "demo"),
  onExample: (name) => submitDemo(name),
  onSuggestion: (name) => submitFrom(name, last?.source ?? "demo"),
  onRetry: () => {
    if (last === undefined) show({ kind: "empty" });
    else submitFrom(last.name, last.source);
  },
};

show(state);
