// Thin adapter: loads the bundled engine and delegates everything to handleCheck.
// Type-only imports from core: a value import would crash on Vercel.
import type { check as CheckFn } from "@phantom/core";
import type { normalize as NormalizeFn } from "@phantom/core/normalize";
import { handleCheck } from "./_lib/handleCheck.js";

interface Engine {
  check: typeof CheckFn;
  normalize: typeof NormalizeFn;
}

interface Req {
  method?: string;
  body?: unknown;
}

interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): unknown;
  send(body: string): unknown;
}

// A variable specifier keeps tsc from resolving the generated file;
// vercel.json includeFiles ships it with the function.
const ENGINE_PATH = "./_lib/engine/dist/engine.mjs";

let engine: Engine | undefined;

async function loadEngine(): Promise<Engine> {
  if (engine === undefined) {
    // Assigned only on success, so a failed load is retried on the next request.
    engine = (await import(ENGINE_PATH)) as Engine;
  }
  return engine;
}

function reply(res: Res, status: number, body: unknown): void {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (status === 405) res.setHeader("Allow", "POST");
  res.status(status).send(JSON.stringify(body));
}

export default async function handler(req: Req, res: Res): Promise<void> {
  let loaded: Engine;
  try {
    loaded = await loadEngine();
  } catch {
    reply(res, 500, { error: "Check failed" });
    return;
  }
  let body: unknown;
  try {
    body = req.body;
  } catch {
    body = undefined;
  }
  const result = await handleCheck(req.method, body, { check: loaded.check, normalize: loaded.normalize });
  reply(res, result.status, result.body);
}
