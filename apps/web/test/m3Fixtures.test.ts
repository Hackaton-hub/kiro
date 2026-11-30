import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Signal, Verdict } from "@phantom/core";
import { isVerdict, lookup } from "../src/demoStore";

function fixture(name: string): Verdict {
  const result = lookup(name);
  if (result.kind !== "found") throw new Error(`fixture ${name} not found`);
  return result.verdict;
}

function signalsById(v: Verdict, id: string): Signal[] {
  return v.signals.filter((s) => s.id === id);
}

function evidenceOf(s: Signal, label: string) {
  return s.evidence.find((e) => e.label === label);
}

const clockRows = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../data/clock.json", import.meta.url)), "utf8"),
) as { model: string; source: string }[];
const gptOssSource = clockRows.find((r) => r.model === "openai/gpt-oss-120b")?.source;

describe.each(["demo-possessed-lib", "demo-snooper-lib"])("%s shared invariants", (name) => {
  it("is found and passes isVerdict (12.4)", () => {
    const result = lookup(name);
    expect(result.kind).toBe("found");
    if (result.kind === "found") expect(isVerdict(result.verdict)).toBe(true);
  });

  it("is demo with a short headline and 1 to 3 reasons (12.5)", () => {
    const v = fixture(name);
    expect(v.demo).toBe(true);
    expect(v.headline.length).toBeLessThanOrEqual(80);
    expect(v.reasons.length).toBeGreaterThanOrEqual(1);
    expect(v.reasons.length).toBeLessThanOrEqual(3);
  });
});

describe("demo-possessed-lib", () => {
  const v = fixture("demo-possessed-lib");

  it("has one install_script and one network signal (12.7)", () => {
    expect(signalsById(v, "eye.install_script")).toHaveLength(1);
    expect(signalsById(v, "eye.network")).toHaveLength(1);
  });

  it("install_script evidence is exact (12.1)", () => {
    const s = signalsById(v, "eye.install_script")[0]!;
    expect(evidenceOf(s, "script")).toMatchObject({
      value: "node scripts/postinstall.js",
      source: "demo/fixtures/eye/demo-possessed-lib/package.json",
    });
    expect(evidenceOf(s, "location")).toMatchObject({
      value: "package.json:7",
      source: "demo/fixtures/eye/demo-possessed-lib/package.json",
    });
  });

  it("network evidence is exact (12.2)", () => {
    const s = signalsById(v, "eye.network")[0]!;
    expect(evidenceOf(s, "network access")).toMatchObject({
      value: "scripts/postinstall.js:7",
      source: "demo/fixtures/eye/demo-possessed-lib/scripts/postinstall.js",
    });
  });

  it("clock signal is weak with cutoff and first-published evidence (12.3)", () => {
    expect(gptOssSource).toBeTruthy();
    const s = signalsById(v, "clock.born_after_cutoff")[0]!;
    expect(s.organ).toBe("clock");
    expect(s.strength).toBe("weak");
    expect(evidenceOf(s, "training cutoff")).toMatchObject({
      value: "2024-06",
      source: gptOssSource,
    });
    expect(evidenceOf(s, "first published")).toMatchObject({
      value: "2026-11-24T08:15:00.000Z",
      source: "demo/fixtures/registry/possessed.json",
    });
  });
});

describe("demo-snooper-lib", () => {
  const v = fixture("demo-snooper-lib");

  it("is BLOCK / POSSESSED", () => {
    expect(v.action).toBe("BLOCK");
    expect(v.diagnosis).toBe("POSSESSED");
  });

  it("has exactly one decisive secret_access signal with exact evidence", () => {
    const list = signalsById(v, "eye.secret_access");
    expect(list).toHaveLength(1);
    expect(list[0]!.strength).toBe("decisive");
    expect(evidenceOf(list[0]!, "secret file access")).toMatchObject({
      value: "index.js:5",
      source: "demo/fixtures/eye/demo-snooper-lib/index.js",
    });
  });
});
