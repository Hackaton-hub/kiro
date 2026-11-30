import type { Verdict } from "@phantom/core";
import { chronology, type ChronologyEntry } from "./chronology";
import { houseView, type HouseView } from "./houseView";
import { timelineView, type TimelineView } from "./timelineView";

export interface AutopsyView {
  house?: HouseView;
  timeline?: TimelineView;
  chronology: ChronologyEntry[];
  /** True when the autopsy could not be built: the page says so instead of showing nothing. */
  failed?: boolean;
}

// Pure and DOM-free. Never throws: on any failure the autopsy sections are
// omitted and `failed` is set, so the verdict card still renders and the page
// tells the visitor that the details are unavailable.
export function autopsyView(v: Verdict): AutopsyView {
  try {
    const house = houseView(v);
    const timeline = timelineView(v);
    const view: AutopsyView = { chronology: chronology(house, timeline) };
    if (house) view.house = house;
    if (timeline) view.timeline = timeline;
    return view;
  } catch {
    return { chronology: [], failed: true };
  }
}
