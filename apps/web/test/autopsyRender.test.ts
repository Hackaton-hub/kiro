// @vitest-environment happy-dom
import type { SignalId, Verdict } from "@phantom/core";
import { beforeEach, describe, expect, it } from "vitest";
import { autopsyView } from "../src/autopsyView";
import { lookup } from "../src/demoStore";
import { render, renderAutopsy, type Handlers } from "../src/render";
import { verdictView } from "../src/verdictView";

const handlers: Handlers = {
  onSubmit: () => {},
  onExample: () => {},
  onSuggestion: () => {},
  onRetry: () => {},
};

const NO_FINDING = "No static-analysis finding is available for this package.";
const FIXTURES = ["demo-healthy-lib", "demo-ghost-lib", "demo-possessed-lib", "demo-snooper-lib"];

let root: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app") as HTMLElement;
});

function fixture(name: string): Verdict {
  const result = lookup(name);
  if (result.kind !== "found") throw new Error(`fixture ${name} not found`);
  return result.verdict;
}

function show(v: Verdict): void {
  render(root, { kind: "verdict", view: verdictView(v), autopsy: autopsyView(v) }, handlers);
}

function signal(id: SignalId, values: string[]): Verdict["signals"][number] {
  return {
    id,
    organ: "eye",
    strength: "strong",
    summary: "Summary.",
    evidence: values.map((value, i) => ({
      label: `label${i}`,
      value,
      source: "test",
      observedAt: "2026-11-26T00:00:00.000Z",
    })),
  };
}

function custom(signals: Verdict["signals"], text = "plain"): Verdict {
  return {
    ...fixture("demo-possessed-lib"),
    package: { ecosystem: "npm", name: text, normalizedName: "plain", source: "web" },
    headline: text,
    reasons: [text],
    signals,
    seams: [],
  };
}

function legendHeads(): string[] {
  return Array.from(root.querySelectorAll(".house-legend .legend-head")).map((n) => n.textContent ?? "");
}

describe("healthy and ghost verdicts", () => {
  it.each(["demo-healthy-lib", "demo-ghost-lib"])("%s: no house, the 5.3 text, no chronology", (name) => {
    show(fixture(name));
    expect(root.querySelector("svg")).toBeNull();
    expect(root.querySelector(".house-legend")).toBeNull();
    expect(root.querySelector(".chronology")).toBeNull();
    expect(root.textContent).toContain(NO_FINDING);
  });

  it("ghost: no timeline", () => {
    show(fixture("demo-ghost-lib"));
    expect(root.querySelector(".timeline")).toBeNull();
  });
});

describe("house heading follows the action", () => {
  const heading = (): string => root.querySelector(".house-section h3")?.textContent ?? "";

  it("a BLOCK verdict says where it misbehaves, with no reassuring note", () => {
    show(fixture("demo-possessed-lib"));
    expect(heading()).toBe("Where it misbehaves");
    expect(root.querySelector(".house-note")).toBeNull();
  });

  // Regression: express online is ALLOW with eye.network, and the page said
  // "Where it misbehaves" under "No problem found: safe to install".
  it("an ALLOW verdict with a finding uses a neutral heading and says nothing was blocked", () => {
    const allow: Verdict = {
      ...fixture("jscodeshift"),
      signals: [signal("eye.network", ["lib/request.js:17"])],
    };
    show(allow);
    expect(root.querySelector(".card-head .badge")?.textContent).toContain("ALLOW");
    expect(heading()).toBe("What the code analysis noticed");
    expect(root.querySelector(".house-note")?.textContent).toBe("None of this blocked the package.");
    expect(root.textContent).not.toContain("Where it misbehaves");
    expect(root.querySelector("svg g.room.room-lit")).not.toBeNull();
    // Organ names stay inside the seam badges (Requirement 4.3).
    expect(root.textContent).not.toMatch(/\bEye\b/);
  });
});

describe("possessed verdict", () => {
  beforeEach(() => show(fixture("demo-possessed-lib")));

  it("shows the house with a legend that ends with the dark rooms", () => {
    expect(root.querySelector("svg")).not.toBeNull();
    expect(legendHeads()).toEqual(["● 1 Entrance · install script", "● 2 Attic · network call"]);
    const last = root.querySelector(".house-legend")?.lastElementChild;
    expect(last?.textContent).toBe("○ Nothing found in: Bedroom, Cellar, Study");
    expect(root.textContent).not.toContain(NO_FINDING);
  });

  it("shows the timeline with both dates, and the chronology", () => {
    const timeline = root.querySelector(".timeline");
    expect(timeline?.textContent).toContain("2024-06");
    expect(timeline?.textContent).toContain("2026-11-24T08:15:00.000Z");
    expect(root.querySelector(".chronology")).not.toBeNull();
  });

  it("numbers in the legend match the numbers in the SVG", () => {
    const svgNumbers = new Map<string, string>();
    for (const room of Array.from(root.querySelectorAll("svg g.room"))) {
      const mark = room.querySelector(".room-mark")?.textContent ?? "";
      svgNumbers.set(room.querySelector(".room-name")?.textContent ?? "", mark);
    }
    expect(svgNumbers.size).toBe(5);
    expect(svgNumbers.get("Entrance")).toBe("1");
    expect(svgNumbers.get("Attic")).toBe("2");
    for (const dark of ["Bedroom", "Cellar", "Study"]) expect(svgNumbers.get(dark)).toBe("○");
    expect(root.querySelectorAll("svg g.room.room-lit")).toHaveLength(2);
    expect(root.querySelectorAll("svg g.room.room-dark")).toHaveLength(3);
  });
});

describe("snooper verdict", () => {
  it("lights only the bedroom, as number 1", () => {
    show(fixture("demo-snooper-lib"));
    const lit = Array.from(root.querySelectorAll("svg g.room.room-lit"));
    expect(lit).toHaveLength(1);
    expect(lit[0]?.querySelector(".room-name")?.textContent).toBe("Bedroom");
    expect(lit[0]?.querySelector(".room-mark")?.textContent).toBe("1");
    expect(legendHeads()).toEqual(["● 1 Bedroom · secret file access"]);
  });
});

describe("legend limits", () => {
  it("shows 3 evidence items, then how many are hidden", () => {
    show(custom([signal("eye.install_script", ["a", "b", "c", "d", "e"])]));
    expect(root.querySelectorAll(".legend-evidence > li")).toHaveLength(4);
    expect(root.querySelector(".legend-more")?.textContent).toBe("+2 more, see chronology");
    expect(root.querySelectorAll(".chronology li")).toHaveLength(5);
  });

  it("has no 'Nothing found in' line when all five rooms are lit", () => {
    const ids: SignalId[] = [
      "eye.install_script",
      "eye.network",
      "eye.secret_access",
      "eye.obfuscation",
      "eye.unexpected_binary",
    ];
    show(custom(ids.map((id) => signal(id, ["x"]))));
    expect(legendHeads()).toHaveLength(5);
    expect(root.textContent).not.toContain("Nothing found in");
    expect(root.querySelectorAll("svg g.room.room-dark")).toHaveLength(0);
  });
});

describe("safe rendering (13.2, 13.3)", () => {
  function expectSafe(): void {
    expect(root.querySelector("[style]")).toBeNull();
    expect(root.querySelector("style")).toBeNull();
  }

  it.each(FIXTURES)("%s: no style attribute and no style element", (name) => {
    show(fixture(name));
    expectSafe();
  });

  it("markup in Verdict strings stays text", () => {
    const markup = '<img src=x onerror=alert(1)></text><style>*{display:none}</style><script>1</script>';
    const v = custom([signal("eye.network", [markup])], markup);
    show(v);
    expectSafe();
    expect(root.querySelector("img, script, iframe")).toBeNull();
    const withHandler = Array.from(root.querySelectorAll("*")).filter((n) =>
      n.getAttributeNames().some((a) => a.startsWith("on")),
    );
    expect(withHandler).toHaveLength(0);
    expect(root.textContent).toContain(markup);
  });
});

describe("autopsy failure is visible", () => {
  it("says the details are unavailable instead of showing nothing", () => {
    const nodes = renderAutopsy(
      verdictView(fixture("demo-possessed-lib")),
      { chronology: [], failed: true },
    );
    const text = nodes.map((n) => n.textContent ?? "").join(" ");
    expect(text).toContain("Autopsy details are unavailable for this verdict.");
    expect(nodes.some((n) => n.querySelector?.("svg"))).toBe(false);
  });
});
