import type { Verdict } from "@phantom/core";

export interface TimelineView {
  cutoff?: string;
  firstPublished?: string;
}

// Pure and DOM-free. Reads only `clock.born_after_cutoff` signals and copies
// the first value of each label unchanged. Malformed input counts as empty.
export function timelineView(v: Verdict): TimelineView | undefined {
  const signals: unknown = v?.signals;
  if (!Array.isArray(signals)) return undefined;

  const view: TimelineView = {};
  for (const signal of signals) {
    if (!signal || signal.id !== "clock.born_after_cutoff") continue;
    const evidence: unknown = signal.evidence;
    if (!Array.isArray(evidence)) continue;
    for (const item of evidence) {
      // Only string values are kept: a malformed value never reaches the page.
      if (!item || typeof item.value !== "string") continue;
      if (view.cutoff === undefined && item.label === "training cutoff") {
        view.cutoff = item.value;
      } else if (
        view.firstPublished === undefined &&
        item.label === "first published"
      ) {
        view.firstPublished = item.value;
      }
    }
  }
  return view.cutoff === undefined && view.firstPublished === undefined
    ? undefined
    : view;
}
