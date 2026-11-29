import { createHash } from 'node:crypto';
import type { Ecosystem } from '../types.js';

export const GRIMOIRE_VERSION = '1';

/** Minimum number of runs (all models combined) that must see a ghost. */
export const MIN_GHOST_RUNS = 2;

export interface GrimoireEntry {
  hash: string;
  ecosystem: Ecosystem;
  models: string[];
  count: number;
  firstAbsentAt: string;
}

export interface GrimoireFile {
  version: string;
  generatedAt: string;
  entries: GrimoireEntry[];
}

/** One ghost seen absent in one run of one model. */
export interface GhostObservation {
  ecosystem: Ecosystem;
  normalizedName: string;
  model: string;
  observedAt: string;
}

export function hashGhost(ecosystem: Ecosystem, normalizedName: string): string {
  return createHash('sha256').update(`${ecosystem}:${normalizedName}`).digest('hex');
}

function earlier(a: string, b: string): string {
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

/**
 * Builds the Grimoire from observations (one per run that saw the ghost).
 * Observations are expected to cover every recorded run, so counts are
 * recomputed from them rather than added to the previous file (no double
 * counting on incremental harvests). Previous entries are kept, with the
 * earliest `firstAbsentAt` and the union of models. Output is sorted by hash
 * and contains hashes only.
 */
export function buildGrimoire(
  observations: readonly GhostObservation[],
  now: string,
  previous?: GrimoireFile,
): GrimoireFile {
  const groups = new Map<string, GrimoireEntry>();

  for (const obs of observations) {
    const hash = hashGhost(obs.ecosystem, obs.normalizedName);
    const entry = groups.get(hash);
    if (entry === undefined) {
      groups.set(hash, {
        hash,
        ecosystem: obs.ecosystem,
        models: [obs.model],
        count: 1,
        firstAbsentAt: obs.observedAt,
      });
    } else {
      entry.count += 1;
      if (!entry.models.includes(obs.model)) entry.models.push(obs.model);
      entry.firstAbsentAt = earlier(entry.firstAbsentAt, obs.observedAt);
    }
  }

  const merged = new Map<string, GrimoireEntry>();
  for (const old of previous?.entries ?? []) {
    merged.set(old.hash, { ...old, models: [...old.models] });
  }
  for (const [hash, entry] of groups) {
    if (entry.count < MIN_GHOST_RUNS) continue;
    const old = merged.get(hash);
    if (old === undefined) {
      merged.set(hash, entry);
    } else {
      merged.set(hash, {
        ...entry,
        models: [...new Set([...old.models, ...entry.models])],
        count: Math.max(entry.count, old.count),
        firstAbsentAt: earlier(old.firstAbsentAt, entry.firstAbsentAt),
      });
    }
  }

  const entries = [...merged.values()]
    .map((e) => ({ ...e, models: [...e.models].sort() }))
    .sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));

  return { version: GRIMOIRE_VERSION, generatedAt: now, entries };
}
