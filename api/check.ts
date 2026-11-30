// SPIKE 2: minimal endpoint over the bundled engine, to verify the Vercel path.
// Replaced by the real adapter in task 9.4; must not be merged as is.
import type { Ecosystem, PackageRef, Verdict, check as CheckFn } from "@phantom/core";
import type { normalize as NormalizeFn } from "@phantom/core/normalize";

interface Engine {
  check: typeof CheckFn;
  normalize: typeof NormalizeFn;
}

// A variable specifier keeps tsc from resolving the generated file;
// vercel.json includeFiles ships it with the function.
const ENGINE_PATH = "./_lib/engine/dist/engine.mjs";

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
}

function isEcosystem(value: unknown): value is Ecosystem {
  return value === "npm" || value === "pypi";
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  let body: unknown;
  try {
    body = req.body;
  } catch {
    body = undefined;
  }
  const record = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const { ecosystem, name } = record;
  if (!isEcosystem(ecosystem) || typeof name !== "string" || name.trim() === "") {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  const engine = (await import(ENGINE_PATH)) as Engine;
  const ref: PackageRef = { ecosystem, name, normalizedName: engine.normalize(ecosystem, name), source: "web" };
  const verdict: Verdict = await engine.check(ref, { now: new Date(), offline: false, timeoutMs: 4000 });
  res.status(200).json(verdict);
}
