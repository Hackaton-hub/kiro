// Entry of the engine bundle used by the Vercel function. Vercel does not compile
// the TypeScript of @phantom/core (a workspace package in node_modules), so
// scripts/build-engine.mjs bundles it into plain JavaScript at install time.
export { check } from "@phantom/core";
export { normalize } from "@phantom/core/normalize";
