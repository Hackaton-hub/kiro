// Online mode client for the autopsy page. No DOM, no module state.
import type { Verdict } from "@phantom/core";
import { isVerdict } from "./demoStore";

/** Client-side time limit for one online check, in milliseconds. */
export const ONLINE_TIMEOUT_MS = 15000;

/**
 * Online mode is opt-in at build time. Only the exact string "1" enables it,
 * so a missing or malformed flag keeps the page in fetch-free demo mode.
 * The caller passes the flag (e.g. `import.meta.env.VITE_PHANTOM_ONLINE`).
 */
export function isOnlineMode(flag: unknown): boolean {
  return flag === "1";
}

/**
 * Asks the server for a verdict. Throws on any failure (network, status,
 * non-JSON body, invalid Verdict) so the caller can never show a favourable
 * result built from missing data.
 */
export async function fetchVerdict(name: string, signal: AbortSignal): Promise<Verdict> {
  const response = await fetch("/api/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ecosystem: "npm", name }),
    signal,
  });
  if (response.status !== 200) {
    throw new Error(`Unexpected status ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!isVerdict(body)) {
    throw new Error("Response is not a valid Verdict");
  }
  return body;
}
