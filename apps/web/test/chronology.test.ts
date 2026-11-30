// @vitest-environment happy-dom
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Verdict } from "@phantom/core";
import { autopsyView } from "../src/autopsyView";
import { chronology } from "../src/chronology";
import { renderChronology } from "../src/render";
import { verdictArb } from "./verdictArb";

// Random labels almost never hit the two timeline labels, so force them on
// the evidence of clock signals some of the time.
const verdictWithClockArb: fc.Arbitrary<Verdict> = fc
  .tuple(verdictArb, fc.boolean())
  .map(([v, relabel]) => {
    if (!relabel) return v;
    return {
      ...v,
      signals: v.signals.map((s) =>
        s.id === "clock.born_after_cutoff"
          ? { ...s, evidence: s.evidence.map((e, i) => ({ ...e, label: i % 2 === 0 ? "training cutoff" : "first published" })) }
          : s,
      ),
    };
  });

describe("chronology", () => {
  it("is empty without house and timeline", () => {
    expect(chronology(undefined, undefined)).toEqual([]);
  });

  // Feature: s8-autopsy-page, Property 4: The chronology contains every evidence value shown
  it("Feature: s8-autopsy-page, Property 4: The chronology contains every evidence value shown", () => {
    // **Validates: Requirements 5.2, 5.10, 6.1, 6.3, 6.4**
    fc.assert(
      fc.property(verdictWithClockArb, (verdict) => {
        const view = autopsyView(verdict);
        const entries = view.chronology;
        const values = entries.map((e) => e.value);

        // Every evidence value of a lit room is listed, verbatim.
        const lit = (view.house?.rooms ?? []).filter((r) => r.lit);
        for (const room of lit) {
          for (const ev of room.evidence) {
            expect(entries.some((e) => e.kind === "finding" && e.label === ev.label && e.value === ev.value)).toBe(true);
          }
        }
        const findingCount = lit.reduce((n, r) => n + r.evidence.length, 0);
        expect(entries.filter((e) => e.kind === "finding")).toHaveLength(findingCount);

        // Every timeline date is listed, verbatim.
        if (view.timeline?.cutoff !== undefined) expect(values).toContain(view.timeline.cutoff);
        if (view.timeline?.firstPublished !== undefined) expect(values).toContain(view.timeline.firstPublished);

        // Every Eye evidence value of the Verdict reaches the chronology.
        for (const s of verdict.signals) {
          if (!s.id.startsWith("eye.")) continue;
          for (const ev of s.evidence) expect(values).toContain(ev.value);
        }

        // The rendered text holds each value, in the same order as the entries.
        const section = renderChronology(entries);
        const items = Array.from(section.querySelectorAll("li"));
        expect(items).toHaveLength(entries.length);
        entries.forEach((entry, i) => {
          expect(items[i]?.textContent).toBe(`${entry.where}: ${entry.label} = ${entry.value}`);
        });
      }),
      { numRuns: 200 },
    );
  });
});
