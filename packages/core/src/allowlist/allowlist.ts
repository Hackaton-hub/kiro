import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalize } from '../normalize.js';
import type { Ecosystem, SignalId, Verdict } from '../types.js';

// Four folders below the repository root, like seance/grimoireFile.ts, so the same
// relative path also works from the bundled engine in api/_lib/engine/dist/.
// Resolved from this file, never from the working directory.
export const DEFAULT_ALLOWLIST_PATH = fileURLToPath(
  new URL('../../../../.phantom/allowlist.json', import.meta.url),
);

export interface AllowlistEntry {
  ecosystem: Ecosystem;
  name: string;
  reason: string;
}

// The list never overrides these. A ghost or known malware is never safe, and a
// check that could not be done (registry unreachable) is never ALLOW.
export const ALLOWLIST_NEVER_OVERRIDES: readonly SignalId[] = [
  'registry.not_found',
  'osv.malware',
  'net.unreachable',
];

const MAX_REASON_LENGTH = 120;
const MAX_HEADLINE_LENGTH = 80;

/** Drops control characters (the file is user-edited text shown in terminals) and trims. */
function cleanReason(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, MAX_REASON_LENGTH).trim();
}

function toEntry(value: unknown): AllowlistEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const e = value as Record<string, unknown>;
  if (e.ecosystem !== 'npm' && e.ecosystem !== 'pypi') return undefined;
  if (typeof e.name !== 'string' || normalize(e.ecosystem, e.name) === '') return undefined;
  if (typeof e.reason !== 'string') return undefined;
  const reason = cleanReason(e.reason);
  if (reason === '') return undefined; // a reason is required: it is shown in the verdict
  return { ecosystem: e.ecosystem, name: e.name, reason };
}

/** Parses the file text. Invalid text gives an empty list; invalid entries are dropped. Never throws. */
export function parseAllowlist(text: string): AllowlistEntry[] {
  try {
    const data: unknown = JSON.parse(text);
    if (!Array.isArray(data)) return [];
    const entries: AllowlistEntry[] = [];
    for (const item of data) {
      const entry = toEntry(item);
      if (entry !== undefined) entries.push(entry);
    }
    return entries;
  } catch {
    return [];
  }
}

/** A missing or unreadable file gives an empty list. Never throws. */
export async function readAllowlist(path: string = DEFAULT_ALLOWLIST_PATH): Promise<AllowlistEntry[]> {
  try {
    return parseAllowlist(await readFile(path, 'utf8'));
  } catch {
    return [];
  }
}

export function findAllowlistEntry(
  entries: readonly AllowlistEntry[],
  ecosystem: Ecosystem,
  name: string,
): AllowlistEntry | undefined {
  const wanted = normalize(ecosystem, name);
  if (wanted === '') return undefined;
  return entries.find((e) => e.ecosystem === ecosystem && normalize(e.ecosystem, e.name) === wanted);
}

/**
 * Turns a REVIEW or BLOCK verdict into ALLOW when the package is allowlisted.
 * Runs after the Judge and does not change its rules. Signals stay in the verdict,
 * so the autopsy still shows what was found.
 */
export function applyAllowlist(verdict: Verdict, entries: readonly AllowlistEntry[]): Verdict {
  if (verdict.action === 'ALLOW') return verdict;
  if (verdict.signals.some((s) => ALLOWLIST_NEVER_OVERRIDES.includes(s.id))) return verdict;
  const entry = findAllowlistEntry(entries, verdict.package.ecosystem, verdict.package.name);
  if (entry === undefined) return verdict;

  const { suggestion: _dropped, ...rest } = verdict;
  return {
    ...rest,
    action: 'ALLOW',
    diagnosis: 'LIVING',
    headline: `Allowlisted: ${entry.reason}`.slice(0, MAX_HEADLINE_LENGTH),
    reasons: [`allowlisted: ${entry.reason}`],
  };
}
