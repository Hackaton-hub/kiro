// Type-only imports: a value import from core would crash on Vercel (see design, "Engine bundle").
import type { CheckContext, Ecosystem, PackageRef, Verdict } from "@phantom/core";

export const MAX_NAME_LENGTH = 214;

function isEcosystem(value: unknown): value is Ecosystem {
  return value === "npm" || value === "pypi";
}

/** Validates the request body. Returns undefined for anything invalid; never throws. */
export function parseCheckBody(body: unknown): { ecosystem: Ecosystem; name: string } | undefined {
  try {
    if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
    const record = body as Record<string, unknown>;
    // Read each property once: a getter could return different values per read.
    const ecosystem = record.ecosystem;
    const name = record.name;
    if (!isEcosystem(ecosystem)) return undefined;
    if (typeof name !== "string" || name.length < 1 || name.length > MAX_NAME_LENGTH) return undefined;
    return { ecosystem, name };
  } catch {
    return undefined;
  }
}

export interface CheckDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  normalize: (ecosystem: Ecosystem, name: string) => string;
}

export interface HandlerResult {
  status: number;
  body: Verdict | { error: string };
}

const fail = (status: number, error: string): HandlerResult => ({ status, body: { error } });

/** Runs the five ordered steps of the design. Never throws; error bodies are fixed strings. */
export async function handleCheck(
  method: string | undefined,
  body: unknown,
  deps: CheckDeps,
): Promise<HandlerResult> {
  try {
    if (method !== "POST") return fail(405, "Method not allowed");
    const parsed = parseCheckBody(body);
    if (parsed === undefined) return fail(400, "Invalid request");
    const normalizedName = deps.normalize(parsed.ecosystem, parsed.name);
    if (normalizedName === "") return fail(400, "Invalid request");
    const ref: PackageRef = {
      ecosystem: parsed.ecosystem,
      name: parsed.name,
      normalizedName,
      source: "web",
    };
    const verdict = await deps.check(ref, { now: new Date(), offline: false, timeoutMs: 4000 });
    return { status: 200, body: verdict };
  } catch {
    // The caught value is never read: it could echo input or internals.
    return fail(500, "Check failed");
  }
}
