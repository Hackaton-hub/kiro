// @vitest-environment happy-dom
// Feature: s8-autopsy-page, Property 3: Each eye signal lights exactly its room
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildHouseSvg } from "../src/houseSvg";
import { houseView, ROOMS } from "../src/houseView";
import { verdictArb } from "./verdictArb";

describe("Feature: s8-autopsy-page, Property 3: Each eye signal lights exactly its room", () => {
  /**
   * **Validates: Requirements 5.1, 5.2, 5.3, 5.6**
   */
  it("lights exactly the rooms of the eye signals, numbered 1 to k in ROOMS order", () => {
    fc.assert(
      fc.property(verdictArb, (verdict) => {
        const present = new Set(verdict.signals.map((s) => s.id));
        const house = houseView(verdict);

        if (!ROOMS.some((r) => present.has(r.signalId))) {
          expect(house).toBeUndefined();
          return;
        }
        expect(house).toBeDefined();
        if (!house) return;

        const svg = buildHouseSvg(house, { packageName: verdict.package.name, color: "blood" });
        const groups = Array.from(svg.querySelectorAll("g.room"));
        expect(groups).toHaveLength(ROOMS.length);

        let expectedNumber = 0;
        ROOMS.forEach((r, i) => {
          const shouldLight = present.has(r.signalId);
          expect(house.rooms[i]?.room).toBe(r.room);
          expect(house.rooms[i]?.lit).toBe(shouldLight);

          const g = groups[i];
          expect(g?.classList.contains(`room-${r.room}`)).toBe(true);
          expect(g?.classList.contains("room-lit")).toBe(shouldLight);
          expect(g?.classList.contains("room-dark")).toBe(!shouldLight);

          const mark = g?.querySelector(".room-mark")?.textContent;
          if (shouldLight) {
            expectedNumber += 1;
            expect(mark).toBe(String(expectedNumber));
          } else {
            expect(mark).toBe("○");
          }
        });

        // Lit rooms carry exactly 1..k, where k is the number of lit rooms.
        const k = ROOMS.filter((r) => present.has(r.signalId)).length;
        expect(expectedNumber).toBe(k);
        expect(svg.querySelectorAll("g.room-lit.room").length).toBe(k);
      }),
      { numRuns: 200 },
    );
  });
});
