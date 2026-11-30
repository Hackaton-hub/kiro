import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Smoke tests on source text: structure and behavior only, never geometry or colors,
// so the drawing can keep evolving. Requirements 13.1 to 13.6.

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const read = (name: string): string => readFileSync(join(SRC, name), "utf8");

// Comments may legitimately mention the forbidden APIs, so they are removed first.
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const NEW_SOURCES = [
  "houseView.ts",
  "timelineView.ts",
  "chronology.ts",
  "autopsyView.ts",
  "houseSvg.ts",
  "render.ts",
];

const FORBIDDEN: [string, RegExp][] = [
  ["innerHTML", /innerHTML/],
  ["outerHTML", /outerHTML/],
  ["insertAdjacentHTML", /insertAdjacentHTML/],
  ['setAttribute("style"', /setAttribute\(\s*["'`]style["'`]/],
  [".style.", /\.style\./],
];

// Class tokens written as plain words with a hyphen. Tokens built from `${...}` are skipped.
function classTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const literal of text.match(/(["'`])(?:(?!\1)[^\\\n]|\\.)*\1/g) ?? []) {
    for (const word of literal.slice(1, -1).split(/\s+/)) {
      if (/^[a-z]+(-[a-z0-9]+)+$/.test(word)) tokens.add(word);
    }
  }
  return tokens;
}

function classesFromHouseSvg(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const m of text.matchAll(/\bclass:\s*(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
    for (const word of (m[2] ?? "").split(/\s+/)) {
      if (/^[a-z]+(-[a-z0-9]+)*$/.test(word)) tokens.add(word);
    }
  }
  return tokens;
}

function functionBody(text: string, signature: string): string {
  const start = text.indexOf(signature);
  expect(start, `${signature} not found`).toBeGreaterThanOrEqual(0);
  const next = text.indexOf("\nexport function", start + signature.length);
  return text.slice(start, next === -1 ? undefined : next);
}

function definedClasses(css: string): Set<string> {
  const defined = new Set<string>();
  for (const m of css.matchAll(/\.([A-Za-z_][\w-]*)/g)) defined.add(m[1] ?? "");
  return defined;
}

describe("safe rendering: source files", () => {
  for (const file of NEW_SOURCES) {
    it(`${file} uses no HTML-string or inline-style API`, () => {
      const code = stripComments(read(file));
      for (const [label, pattern] of FORBIDDEN) {
        expect(pattern.test(code), `${file} contains ${label}`).toBe(false);
      }
    });
  }

  it("houseSvg.ts has no <animate element", () => {
    expect(/<animate/i.test(stripComments(read("houseSvg.ts")))).toBe(false);
    expect(/["'`]animate(Transform|Motion)?["'`]/.test(stripComments(read("houseSvg.ts")))).toBe(false);
  });
});

// Classes that only mark a group or a paint-by-attribute shape (gradient fill set in the SVG,
// or a plain wrapper). They carry no rule on purpose; other tests select on `room`.
const STRUCTURAL_HOOKS = new Set([
  "house-floors",
  "house-walls",
  "moonlight",
  "pumpkin",
  "room",
  "room-beam",
  "room-glow",
  "scenery",
  "vignette",
]);

describe("safe rendering: styles.css", () => {
  const css = stripComments(read("styles.css"));

  it("the button rule has font: inherit", () => {
    const rule = css.match(/(?:^|\})\s*button\s*\{([^}]*)\}/);
    expect(rule, "button rule not found").not.toBeNull();
    expect(/font\s*:\s*inherit\s*;/.test(rule?.[1] ?? "")).toBe(true);
  });

  it("defines every class used by houseSvg.ts", () => {
    const defined = definedClasses(css);
    const used = classesFromHouseSvg(stripComments(read("houseSvg.ts")));
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].filter((c) => !defined.has(c) && !STRUCTURAL_HOOKS.has(c)).sort();
    expect(missing).toEqual([]);
  });

  it("defines every class used by the legend code in render.ts", () => {
    const defined = definedClasses(css);
    const body = functionBody(stripComments(read("render.ts")), "export function renderHouseLegend");
    const used = classTokens(body);
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].filter((c) => !defined.has(c)).sort();
    expect(missing).toEqual([]);
  });

  it("has no infinite animation", () => {
    expect(/infinite/i.test(css)).toBe(false);
  });

  it("declares only the ph-light-on and ph-flicker keyframes", () => {
    const names = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]).sort();
    expect(names).toEqual(["ph-flicker", "ph-light-on"]);
  });

  it("turns animations off under prefers-reduced-motion: reduce", () => {
    const start = css.search(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
    expect(start).toBeGreaterThanOrEqual(0);
    const open = css.indexOf("{", start);
    let depth = 0;
    let end = open;
    for (let i = open; i < css.length; i++) {
      if (css[i] === "{") depth++;
      if (css[i] === "}" && --depth === 0) {
        end = i;
        break;
      }
    }
    expect(/animation\s*:\s*none/.test(css.slice(open, end))).toBe(true);
  });
});
