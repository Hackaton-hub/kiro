import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

// Static source checks only: nothing from api/ is executed.
const root = resolve(__dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "dist" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSources(full));
    else if (entry.name.endsWith(".ts")) out.push(relative(root, full).split("\\").join("/"));
  }
  return out;
}

const handlerFiles = ["api/check.ts", "api/_lib/handleCheck.ts"];

describe("api handler safety", () => {
  it.each(handlerFiles)("%s has no console, process.env or Node I/O import", (file) => {
    const src = read(file);
    expect(src).not.toMatch(/\bconsole\./);
    expect(src).not.toMatch(/\bprocess\.env\b/);
    expect(src).not.toMatch(/["'](?:node:)?(?:fs|child_process|http)["']/);
  });

  it("api/check.ts sets the three response headers", () => {
    const src = read("api/check.ts");
    expect(src).toMatch(/setHeader\(\s*"Content-Type",\s*"application\/json"\s*\)/);
    expect(src).toMatch(/setHeader\(\s*"Cache-Control",\s*"no-store"\s*\)/);
    expect(src).toMatch(/setHeader\(\s*"X-Content-Type-Options",\s*"nosniff"\s*\)/);
  });

  // Test files are excluded: they run under Node, where a value import is fine.
  it("only api/_lib/engine/entry.ts value-imports @phantom/core", () => {
    const offenders: string[] = [];
    const files = listSources(join(root, "api")).filter(
      (f) => f !== "api/_lib/engine/entry.ts" && !/\.test\.ts$/.test(f),
    );
    expect(files).toContain("api/check.ts");
    for (const file of files) {
      const src = read(file);
      const importLike = /(?:^|\n)\s*(import|export)\s+(type\s+)?[^;]*?from\s+["']@phantom\/core(?:\/[^"']*)?["']/g;
      for (const m of src.matchAll(importLike)) if (m[2] === undefined) offenders.push(file);
      if (/\bimport\(\s*["']@phantom\/core|\brequire\(\s*["']@phantom\/core/.test(src)) offenders.push(file);
      if (/(?:^|\n)\s*import\s+["']@phantom\/core/.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});

describe("deployment config", () => {
  const config = JSON.parse(read("vercel.json")) as {
    installCommand?: string;
    functions?: Record<string, { includeFiles?: string; maxDuration?: number }>;
    headers?: Array<{ headers: Array<{ key: string }> }>;
  };

  it("builds the engine after install", () => {
    expect(config.installCommand).toBe("pnpm install --frozen-lockfile && node scripts/build-engine.mjs");
  });

  it("configures the check function", () => {
    expect(config.functions?.["api/check.ts"]).toEqual({
      includeFiles: "{data,grimoire,api/_lib/engine/dist}/**",
      maxDuration: 20,
    });
  });

  it("keeps the Content-Security-Policy header", () => {
    const keys = (config.headers ?? []).flatMap((h) => h.headers.map((x) => x.key));
    expect(keys).toContain("Content-Security-Policy");
  });

  it("build script writes the engine bundle", () => {
    expect(read("scripts/build-engine.mjs")).toContain("api/_lib/engine/dist/engine.mjs");
  });
});
