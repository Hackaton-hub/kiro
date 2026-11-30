import { ROOMS, type HouseView } from "./houseView";
import type { TimelineView } from "./timelineView";

export interface ChronologyEntry {
  kind: "date" | "finding";
  where: string;
  label: string;
  value: string;
}

// Pure and DOM-free. Values are copied verbatim, never truncated.
// Order: training cutoff, first published, then lit rooms in ROOMS order.
export function chronology(
  house: HouseView | undefined,
  timeline: TimelineView | undefined,
): ChronologyEntry[] {
  const entries: ChronologyEntry[] = [];

  if (timeline && typeof timeline.cutoff === "string") {
    entries.push({
      kind: "date",
      where: "Model memory",
      label: "training cutoff",
      value: timeline.cutoff,
    });
  }
  if (timeline && typeof timeline.firstPublished === "string") {
    entries.push({
      kind: "date",
      where: "Package birth",
      label: "first published",
      value: timeline.firstPublished,
    });
  }

  const rooms = Array.isArray(house?.rooms) ? house.rooms : [];
  for (const def of ROOMS) {
    const room = rooms.find((r) => r?.room === def.room);
    if (!room || !room.lit || !Array.isArray(room.evidence)) continue;
    for (const ev of room.evidence) {
      if (!ev) continue;
      entries.push({
        kind: "finding",
        where: `${def.roomName} (${def.topic})`,
        label: ev.label,
        value: ev.value,
      });
    }
  }

  return entries;
}
