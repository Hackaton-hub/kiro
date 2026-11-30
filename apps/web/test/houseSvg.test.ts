// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import * as houseSvgModule from "../src/houseSvg";
import { buildHouseSvg, roomNumbers } from "../src/houseSvg";
import { ROOMS, type HouseView, type RoomId } from "../src/houseView";

const SVG_NS = "http://www.w3.org/2000/svg";

function house(lit: RoomId[]): HouseView {
  return {
    rooms: ROOMS.map((r) => ({
      ...r,
      lit: lit.includes(r.room),
      evidence: lit.includes(r.room) ? [{ label: "reads file", value: "~/.ssh/id_rsa" }] : [],
    })),
  };
}

function build(lit: RoomId[]): SVGSVGElement {
  return buildHouseSvg(house(lit), { packageName: "demo-lib", color: "blood" });
}

function mark(svg: SVGSVGElement, room: RoomId): string | undefined {
  return svg.querySelector(`.room-${room} .room-mark`)?.textContent ?? undefined;
}

describe("buildHouseSvg structure", () => {
  it("builds an accessible SVG with five rooms", () => {
    const svg = build(["entrance"]);
    expect(svg.namespaceURI).toBe(SVG_NS);
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.querySelector("title#house-title")?.textContent).toContain("demo-lib");
    expect(svg.querySelector("desc#house-desc")?.textContent).toBeTruthy();
    expect(svg.querySelectorAll(".room")).toHaveLength(5);
    for (const room of Array.from(svg.querySelectorAll(".room"))) {
      const title = Array.from(room.children).find((c) => c.tagName.toLowerCase() === "title");
      expect(title?.textContent).toBeTruthy();
    }
  });

  it("marks rooms as lit or dark", () => {
    const svg = build(["attic"]);
    expect(svg.querySelectorAll(".room.room-lit")).toHaveLength(1);
    expect(svg.querySelectorAll(".room.room-dark")).toHaveLength(4);
    expect(svg.querySelector(".room-attic")?.classList.contains("room-lit")).toBe(true);
  });

  it("uses no style attribute", () => {
    const svg = build(ROOMS.map((r) => r.room));
    expect(svg.hasAttribute("style")).toBe(false);
    expect(svg.querySelector("[style]")).toBeNull();
  });
});

describe("room numbers", () => {
  it("numbers lit rooms in ROOMS order (possessed)", () => {
    const svg = build(["attic", "entrance"]);
    expect(mark(svg, "entrance")).toBe("1");
    expect(mark(svg, "attic")).toBe("2");
  });

  it("numbers a single lit room (snooper)", () => {
    const svg = build(["bedroom"]);
    expect(mark(svg, "bedroom")).toBe("1");
  });

  it("shows ○ in dark rooms", () => {
    const svg = build(["entrance"]);
    for (const room of ["attic", "bedroom", "cellar", "study"] as const) {
      expect(mark(svg, room)).toBe("○");
    }
  });

  it("roomNumbers returns consecutive numbers for lit rooms only", () => {
    const numbers = roomNumbers(house(["study", "attic", "cellar"]));
    expect(Array.from(numbers.entries())).toEqual([
      ["attic", 1],
      ["cellar", 2],
      ["study", 3],
    ]);
    expect(roomNumbers(house([])).size).toBe(0);
  });
});

describe("house text content", () => {
  it("has no 'Nothing found' text and no evidence text in visible content", () => {
    const svg = build(["entrance", "bedroom"]);
    const visible = Array.from(svg.querySelectorAll("text"))
      .map((t) => t.textContent)
      .join(" ");
    expect(svg.textContent).not.toContain("Nothing found");
    expect(visible).not.toContain("reads file");
    expect(visible).not.toContain("id_rsa");
  });

  it("shows no organ name", () => {
    const text = build(["entrance"]).textContent ?? "";
    for (const organ of ["Séance", "Seance", "Grimoire", "Clock", "Medium", "Eye", "Ledger"]) {
      expect(text).not.toContain(organ);
    }
  });

  it("does not export wrapText", () => {
    expect("wrapText" in houseSvgModule).toBe(false);
  });
});
