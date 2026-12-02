// @vitest-environment happy-dom
import type { Organ, Verdict } from "@phantom/core";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { autopsyView } from "../src/autopsyView";
import { lookup } from "../src/demoStore";
import { render, renderSeamBadges, type Handlers } from "../src/render";
import { ORGAN_NAMES, seamBadges } from "../src/seamBadges";
import { verdictView } from "../src/verdictView";

const handlers: Handlers = {
  onSubmit: () => {},
  onExample: () => {},
  onSuggestion: () => {},
  onRetry: () => {},
};

const FIXTURES = [
  "demo-healthy-lib",
  "demo-ghost-lib",
  "demo-possessed-lib",
  "demo-snooper-lib",
  "react-codeshift",
  "jscodeshift",
];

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
  render(
    root,
    { kind: "verdict", view: verdictView(v), autopsy: autopsyView(v), seams: seamBadges(v) },
    handlers,
  );
}

function withSeams(seams: unknown): Verdict {
  return { ...fixture("demo-ghost-lib"), seams } as Verdict;
}

describe("seam badges: one per seam, in order (4.1, 4.2)", () => {
  it("possessed fixture gives the Registry, Clock and Eye badges, in Verdict order", () => {
    expect(seamBadges(fixture("demo-possessed-lib")).map((b) => b.text)).toEqual([
      "Registry · AI agent commands × package registries",
      "Clock · model training cutoffs × package publication dates",
      "Eye · static code analysis × package install scripts",
    ]);
  });

  it("react-codeshift fixture gives a Registry badge then a Name badge", () => {
    const texts = seamBadges(fixture("react-codeshift")).map((b) => b.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toMatch(/^Registry · /);
    expect(texts[1]).toMatch(/^Name · /);
  });

  it("renders one li.seam-badge per seam, in order", () => {
    const v = fixture("react-codeshift");
    show(v);
    const items = Array.from(root.querySelectorAll(".seam-badges .seam-badge"));
    expect(items.map((i) => i.textContent)).toEqual(seamBadges(v).map((b) => b.text));
  });
});

describe("organ display names (4.2)", () => {
  it.each([
    ["registry", "Registry"],
    ["osv", "OSV"],
    ["name", "Name"],
    ["grimoire", "Grimoire"],
    ["ledger", "Ledger"],
    ["clock", "Clock"],
    ["medium", "Medium"],
    ["eye", "Eye"],
  ] as const)("%s maps to %s", (organ, display) => {
    expect(ORGAN_NAMES[organ]).toBe(display);
    const [badge] = seamBadges(withSeams([{ organ, worlds: ["a", "b"] }]));
    expect(badge?.text).toBe(`${display} · a × b`);
  });
});

describe("empty seams (4.4)", () => {
  it("renderSeamBadges returns undefined", () => {
    expect(renderSeamBadges([])).toBeUndefined();
  });

  it.each([undefined, null, "eye", { organ: "eye", worlds: ["a", "b"] }])(
    "seams that is not an array (%j) gives no badge",
    (seams) => {
      expect(seamBadges(withSeams(seams))).toEqual([]);
    },
  );

  it("the page has no .seam-badges element", () => {
    show(withSeams([]));
    expect(root.querySelector(".seam-badges")).toBeNull();
  });
});

describe("markup in worlds stays text (4.6, 4.7)", () => {
  it("creates no img and no style attribute", () => {
    const evil = '<img src=x onerror="alert(1)"><b style="color:red">x</b>';
    show(withSeams([{ organ: "eye", worlds: [evil, '<span style="top:0">y</span>'] }]));
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("[style]")).toBeNull();
    expect(root.querySelector(".seam-badge")?.textContent).toContain(evil);
  });
});

describe("organ names only in badges (4.3)", () => {
  it.each(FIXTURES)("%s has no organ name outside the badges", (name) => {
    show(fixture(name));
    root.querySelectorAll(".seam-badge").forEach((n) => n.remove());
    const text = root.textContent ?? "";
    for (const display of Object.values(ORGAN_NAMES)) {
      expect(text, display).not.toMatch(new RegExp(`\\b${display}\\b`));
    }
  });
});

describe("malformed seams are skipped (4.1)", () => {
  it("skips unknown organs and bad worlds without throwing", () => {
    const good = { organ: "eye", worlds: ["a", "b"] };
    const bad = [
      { organ: "constructor", worlds: ["a", "b"] },
      { organ: "ghost", worlds: ["a", "b"] },
      { organ: "eye", worlds: ["a"] },
      { organ: "eye", worlds: ["a", 2] },
      { organ: "eye" },
      null,
      "eye",
    ];
    const v = withSeams([...bad, good]);
    expect(() => seamBadges(v)).not.toThrow();
    expect(seamBadges(v).map((b) => b.text)).toEqual(["Eye · a × b"]);
  });

  it("never throws and yields at most one badge per seam (property)", () => {
    const organs = fc.constantFrom<unknown>(...Object.keys(ORGAN_NAMES), "nope", 3, undefined);
    const seam = fc.record(
      { organ: organs, worlds: fc.anything() },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(fc.array(fc.oneof(seam, fc.anything())), (seams) => {
        const badges = seamBadges(withSeams(seams));
        expect(badges.length).toBeLessThanOrEqual(seams.length);
        for (const b of badges) expect(Object.keys(ORGAN_NAMES)).toContain(b.organ satisfies Organ);
      }),
      { numRuns: 100 },
    );
  });
});
