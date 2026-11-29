import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ecosystem } from '../types.js';
import type { GhostObservation } from './grimoireBuilder.js';

/**
 * One extracted name from one run. Stored under `.local/` (git-ignored), so
 * plaintext names are allowed here. Ghosts seen only once stay in these files
 * and never reach the Grimoire.
 */
export interface LocalHarvestRecord {
  model: string;
  promptId: string;
  runIndex: number; // 0-based, within the model's runs
  ecosystem: Ecosystem;
  rawName: string;
  normalizedName: string;
  exists: boolean | null; // null = unverified (registry error or timeout)
  observedAt: string; // ISO 8601
}

export function runKey(model: string, promptId: string, runIndex: number): string {
  return JSON.stringify([model, promptId, runIndex]);
}

function isRecord(value: unknown): value is LocalHarvestRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.model === 'string' &&
    typeof r.promptId === 'string' &&
    typeof r.runIndex === 'number' &&
    (r.ecosystem === 'npm' || r.ecosystem === 'pypi') &&
    typeof r.rawName === 'string' &&
    typeof r.normalizedName === 'string' &&
    (typeof r.exists === 'boolean' || r.exists === null) &&
    typeof r.observedAt === 'string'
  );
}

/** Reads every `*.json` batch in `dir`. A missing dir or a bad file is skipped. */
export function readLocalBatch(dir: string): LocalHarvestRecord[] {
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
  } catch {
    return [];
  }

  const seen = new Set<string>();
  const out: LocalHarvestRecord[] = [];
  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    for (const item of parsed) {
      if (!isRecord(item)) continue;
      const key = JSON.stringify([
        item.model,
        item.promptId,
        item.runIndex,
        item.ecosystem,
        item.normalizedName,
      ]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

/** Writes one new batch file; existing batches are never overwritten. */
export function writeLocalBatch(dir: string, records: readonly LocalHarvestRecord[]): void {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const existing = new Set(readdirSync(dir));
  let name = `${stamp}.json`;
  for (let i = 1; existing.has(name); i += 1) name = `${stamp}-${i}.json`;
  writeFileSync(join(dir, name), JSON.stringify(records, null, 2) + '\n', 'utf8');
}

/** Keys of runs that already produced records, so a later harvest can skip them. */
export function recordedRunKeys(records: readonly LocalHarvestRecord[]): Set<string> {
  return new Set(records.map((r) => runKey(r.model, r.promptId, r.runIndex)));
}

/** Confirmed ghosts only: unverified names are never treated as ghosts. */
export function toGhostObservations(records: readonly LocalHarvestRecord[]): GhostObservation[] {
  return records
    .filter((r) => r.exists === false)
    .map((r) => ({
      ecosystem: r.ecosystem,
      normalizedName: r.normalizedName,
      model: r.model,
      observedAt: r.observedAt,
    }));
}
