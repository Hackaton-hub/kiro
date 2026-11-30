// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ROOMS, type HouseView } from "../src/houseView";
import { renderHouseLegend } from "../src/render";

function house(lit: Record<string, number>): HouseView {
  return {
    rooms: ROOMS.map((r) => ({
      ...r,
      lit: r.room in lit,
      evidence: Array.from({ length: lit[r.room] ?? 0 }, (_, i) => ({
        label: `label${i}`,
        value: `value${i}`,
      })),
    })),
  };
}

describe("renderHouseLegend", () => {
  it("lists lit rooms with capped evidence and a dark line", () => {
    const ol = renderHouseLegend(house({ entrance: 5, bedroom: 0 }), "blood");
    expect(ol.tagName).toBe("OL");
    const items = Array.from(ol.children);
    expect(items).toHaveLength(3);
    expect(items[0]?.querySelector(".legend-head")?.textContent).toBe("● 1 Entrance · install script");
    expect(items[0]?.querySelectorAll(".legend-evidence > li")).toHaveLength(4);
    expect(items[0]?.querySelector(".legend-more")?.textContent).toBe("+2 more, see chronology");
    expect(items[1]?.querySelector(".legend-evidence")?.textContent).toBe("No evidence recorded");
    expect(items[2]?.textContent).toBe("○ Nothing found in: Attic, Cellar, Study");
  });

  it("omits the dark line when every room is lit", () => {
    const all = Object.fromEntries(ROOMS.map((r) => [r.room, 1]));
    const ol = renderHouseLegend(house(all), "blood");
    expect(ol.querySelector(".legend-dark")).toBeNull();
  });
});
