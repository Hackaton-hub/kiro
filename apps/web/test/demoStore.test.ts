import { describe, expect, it } from "vitest";
import type { Verdict } from "@phantom/core";
import { normalize } from "@phantom/core/normalize";
import { isVerdict, lookup } from "../src/demoStore";

function fixture(name: string): Verdict {
  const result = lookup(name);
  if (result.kind !== "found") throw new Error(`fixture ${name} not found`);
  return result.verdict;
}

// Deep clone so variants never mutate the shared fixture objects.
function variant(name: string): Record<string, unknown> {
  return structuredClone(fixture(name)) as unknown as Record<string, unknown>;
}

const NAMES = ["demo-healthy-lib", "demo-ghost-lib", "demo-possessed-lib"];

describe("demo fixtures", () => {
  it.each(NAMES)("%s passes isVerdict via lookup", (name) => {
    expect(lookup(name).kind).toBe("found");
  });

  it.each(NAMES)("%s respects shared invariants (1.7)", (name) => {
    const v = fixture(name);
    expect(v.demo).toBe(true);
    expect(v.headline.length).toBeLessThanOrEqual(80);
    expect(v.reasons.length).toBeLessThanOrEqual(3);
    if (v.action !== "ALLOW") expect(v.reasons.length).toBeGreaterThanOrEqual(1);
    for (const s of v.signals) expect(s.evidence.length).toBeGreaterThanOrEqual(1);
  });

  it("healthy is ALLOW / LIVING (1.2)", () => {
    const v = fixture("demo-healthy-lib");
    expect(v.action).toBe("ALLOW");
    expect(v.diagnosis).toBe("LIVING");
    // The real Judge gives an ALLOW no reason (isVerdict allows 0 reasons for ALLOW).
    expect(v.reasons).toEqual([]);
  });

  it("ghost is BLOCK / GHOST with registry.not_found (1.3)", () => {
    const v = fixture("demo-ghost-lib");
    expect(v.action).toBe("BLOCK");
    expect(v.diagnosis).toBe("GHOST");
    expect(v.signals.map((s) => s.id)).toContain("registry.not_found");
  });

  it("react-codeshift is BLOCK / GHOST with a suggestion to jscodeshift (1.3)", () => {
    const v = fixture("react-codeshift");
    expect(v.action).toBe("BLOCK");
    expect(v.diagnosis).toBe("GHOST");
    const ids = v.signals.map((s) => s.id);
    expect(ids).toContain("registry.not_found");
    expect(ids).toContain("name.lookalike");
    expect(v.suggestion?.name).toBe("jscodeshift");
  });

  it("the suggested jscodeshift is ALLOW / LIVING, so the suggestion leads somewhere (1.3)", () => {
    const v = fixture("jscodeshift");
    expect(v.action).toBe("ALLOW");
    expect(v.diagnosis).toBe("LIVING");
  });

  it("possessed is BLOCK / POSSESSED with install_script and network evidence (1.4, 1.5)", () => {
    const v = fixture("demo-possessed-lib");
    expect(v.action).toBe("BLOCK");
    expect(v.diagnosis).toBe("POSSESSED");
    const ids = v.signals.map((s) => s.id);
    expect(ids).toContain("eye.install_script");
    expect(ids).toContain("eye.network");
    for (const s of v.signals.filter((x) => x.organ === "eye")) {
      expect(s.evidence.some((e) => /\S+:\d+$/.test(e.value))).toBe(true);
    }
  });
});

describe("isVerdict (I8)", () => {
  it("accepts ALLOW with 0 reasons", () => {
    const v = variant("demo-healthy-lib");
    v["reasons"] = [];
    expect(isVerdict(v)).toBe(true);
  });

  it("rejects BLOCK with 0 reasons", () => {
    const v = variant("demo-ghost-lib");
    v["reasons"] = [];
    expect(isVerdict(v)).toBe(false);
  });

  it("rejects 4 reasons", () => {
    const v = variant("demo-ghost-lib");
    v["reasons"] = ["a", "b", "c", "d"];
    expect(isVerdict(v)).toBe(false);
  });

  it.each(["contractVersion", "action", "diagnosis", "reasons", "headline", "signals", "seams", "package"])(
    "rejects a missing %s field",
    (field) => {
      const v = variant("demo-ghost-lib");
      delete v[field];
      expect(isVerdict(v)).toBe(false);
    },
  );

  it("rejects an unknown action", () => {
    const v = variant("demo-ghost-lib");
    v["action"] = "DENY";
    expect(isVerdict(v)).toBe(false);
  });
});

describe("lookup", () => {
  it("normalizes the typed name before the lookup (2.5)", () => {
    const expected = fixture("demo-ghost-lib");
    expect(normalize("npm", "Demo-Ghost-Lib")).toBe("demo-ghost-lib");
    expect(lookup("Demo-Ghost-Lib")).toEqual({ kind: "found", verdict: expected });
  });

  it("finds names with surrounding spaces or upper case (2.5, 2.6)", () => {
    expect(normalize("npm", "  demo-ghost-lib  ")).toBe("demo-ghost-lib");
    expect(lookup("  demo-ghost-lib  ")).toEqual({ kind: "found", verdict: fixture("demo-ghost-lib") });
    expect(normalize("npm", "DEMO-HEALTHY-LIB")).toBe("demo-healthy-lib");
    expect(lookup("DEMO-HEALTHY-LIB")).toEqual({ kind: "found", verdict: fixture("demo-healthy-lib") });
  });

  it("drops a trailing @version before the lookup (2.5)", () => {
    expect(normalize("npm", "demo-possessed-lib@1.0.0")).toBe("demo-possessed-lib");
    expect(lookup("demo-possessed-lib@1.0.0")).toEqual({
      kind: "found",
      verdict: fixture("demo-possessed-lib"),
    });
  });

  it.each(["", "   "])("returns unknown for the empty name %j (2.6, 2.7)", (name) => {
    expect(lookup(name)).toEqual({ kind: "unknown" });
  });

  it("returns unknown for a prototype-like name (2.3)", () => {
    expect(lookup("constructor")).toEqual({ kind: "unknown" });
  });
});
