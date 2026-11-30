// Bundles @phantom/core into api/_lib/engine/dist/engine.mjs for the Vercel function.
// The output sits 4 folders below the repository root, like
// packages/core/src/seance/grimoireFile.ts, so its import.meta.url path
// "../../../../grimoire/grimoire.json" still reaches the root grimoire file.
import { build } from "esbuild";

await build({
  entryPoints: ["api/_lib/engine/entry.ts"],
  outfile: "api/_lib/engine/dist/engine.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
});
