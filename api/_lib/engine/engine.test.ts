import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Builds the engine bundle, then runs it in a plain `node` process (no tsx, no
// Vitest, no TypeScript loader) the way the Vercel function loads it.
// Offline demo mode: no outgoing network call.
const root = resolve(__dirname, "..", "..", "..");
const bundle = join(root, "api", "_lib", "engine", "dist", "engine.mjs");

const childScript = `
import { fileURLToPath } from "node:url";
const bundleUrl = process.argv[1];
const fixturesDir = process.argv[2];
const { check, normalize } = await import(bundleUrl);
const normalizedName = normalize("npm", "demo-ghost-lib");
const ref = { ecosystem: "npm", name: "demo-ghost-lib", normalizedName, source: "web" };
const verdict = await check(ref, { now: new Date(), offline: true, timeoutMs: 4000, fixturesDir });
const grimoireUrl = new URL("../../../../grimoire/grimoire.json", bundleUrl);
process.stdout.write(JSON.stringify({
  action: verdict.action,
  diagnosis: verdict.diagnosis,
  grimoirePath: fileURLToPath(grimoireUrl),
}));
`;

describe("engine bundle under plain Node", () => {
  it("builds, blocks demo-ghost-lib offline and finds the Grimoire", () => {
    execFileSync(process.execPath, ["scripts/build-engine.mjs"], {
      cwd: root,
      timeout: 120_000,
      stdio: "pipe",
    });
    expect(existsSync(bundle)).toBe(true);

    const out = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        childScript,
        "--",
        // pathToFileURL, not "file://" + path: Windows paths need the proper URL form.
        pathToFileURL(bundle).href,
        join(root, "demo", "fixtures"),
      ],
      { cwd: root, timeout: 60_000, encoding: "utf8" },
    );
    const result = JSON.parse(out) as { action: string; diagnosis: string; grimoirePath: string };

    expect(result.action).toBe("BLOCK");
    expect(result.diagnosis).toBe("GHOST");
    expect(resolve(result.grimoirePath)).toBe(join(root, "grimoire", "grimoire.json"));
    expect(existsSync(join(root, "grimoire", "grimoire.json"))).toBe(true);
  }, 180_000);
});
