import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const srcDir = join(webRoot, "src");
const normalizePath = resolve(webRoot, "../../packages/core/src/normalize.ts");

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.isFile() && full.endsWith(".ts")) out.push(full);
  }
  return out.sort();
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
}

interface StaticImport {
  specifier: string;
  isTypeOnly: boolean;
}

// Finds static import and re-export statements, including multi-line ones.
function staticImports(source: string): StaticImport[] {
  const pattern = /^[ \t]*(import|export)\s+(type\s+)?(?:([^;'"]*?)\s+from\s+)?["']([^"']+)["']/gm;
  const found: StaticImport[] = [];
  for (const match of stripComments(source).matchAll(pattern)) {
    found.push({ specifier: match[4] ?? "", isTypeOnly: match[2] !== undefined });
  }
  return found;
}

describe("self-hosted fonts", () => {
  const files = {
    "index.html": join(webRoot, "index.html"),
    "src/styles.css": join(srcDir, "styles.css"),
    "src/main.ts": join(srcDir, "main.ts"),
  };

  for (const [label, path] of Object.entries(files)) {
    it(`${label} has no Google Fonts host`, () => {
      const text = read(path);
      expect(text).not.toContain("fonts.googleapis.com");
      expect(text).not.toContain("fonts.gstatic.com");
    });
  }

  it("main.ts imports the four font CSS files", () => {
    const imports = staticImports(read(files["src/main.ts"])).map((i) => i.specifier);
    for (const css of [
      "@fontsource/inter/400.css",
      "@fontsource/inter/700.css",
      "@fontsource/jetbrains-mono/400.css",
      "@fontsource/creepster/400.css",
    ]) {
      expect(imports).toContain(css);
    }
  });

  it("styles.css has no @import and no remote URL", () => {
    const css = read(files["src/styles.css"]);
    expect(css).not.toMatch(/@import/);
    expect(css).not.toMatch(/https?:\/\//);
  });

  it("vite.config.ts sets assetsInlineLimit to 0", () => {
    const config = stripComments(read(join(webRoot, "vite.config.ts")));
    expect(config).toMatch(/assetsInlineLimit\s*:\s*0\s*[,}\n]/);
  });
});

describe("core imports stay browser-safe", () => {
  it("finds source files to check", () => {
    expect(listTsFiles(srcDir).length).toBeGreaterThan(0);
  });

  it("no file in apps/web/src value-imports the @phantom/core entry point", () => {
    const offenders: string[] = [];
    for (const file of listTsFiles(srcDir)) {
      for (const imp of staticImports(read(file))) {
        if (imp.specifier === "@phantom/core" && !imp.isTypeOnly) {
          offenders.push(relative(webRoot, file));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no file in apps/web/src dynamically imports the @phantom/core entry point", () => {
    const dynamic = /\bimport\s*\(\s*["']@phantom\/core["']\s*\)/;
    const offenders = listTsFiles(srcDir)
      .filter((file) => dynamic.test(stripComments(read(file))))
      .map((file) => relative(webRoot, file));
    expect(offenders).toEqual([]);
  });

  it("packages/core/src/normalize.ts has only type imports", () => {
    const valueImports = staticImports(read(normalizePath)).filter((i) => !i.isTypeOnly);
    expect(valueImports).toEqual([]);
  });

  it("the import scanner handles multi-line and type-only forms", () => {
    const sample = [
      'import type {',
      "  A,",
      "  B,",
      '} from "@phantom/core";',
      "import {",
      "  x,",
      '} from "@phantom/core";',
      'import "./side-effect";',
      '// import { y } from "@phantom/core";',
    ].join("\n");
    expect(staticImports(sample)).toEqual([
      { specifier: "@phantom/core", isTypeOnly: true },
      { specifier: "@phantom/core", isTypeOnly: false },
      { specifier: "./side-effect", isTypeOnly: false },
    ]);
  });
});
