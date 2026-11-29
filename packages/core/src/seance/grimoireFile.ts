import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { GrimoireEntry, GrimoireFile } from './grimoireBuilder.js';
import { hashGhost } from './grimoireBuilder.js';
import type { Ecosystem } from '../types.js';

export const DEFAULT_GRIMOIRE_PATH = fileURLToPath(
  new URL('../../../../grimoire/grimoire.json', import.meta.url),
);

function isEntry(value: unknown): value is GrimoireEntry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.hash === 'string' &&
    (e.ecosystem === 'npm' || e.ecosystem === 'pypi') &&
    Array.isArray(e.models) &&
    e.models.every((m) => typeof m === 'string') &&
    typeof e.count === 'number' &&
    typeof e.firstAbsentAt === 'string'
  );
}

export function parseGrimoire(text: string): GrimoireFile | undefined {
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null) return undefined;
    const f = data as Record<string, unknown>;
    if (typeof f.version !== 'string' || typeof f.generatedAt !== 'string') return undefined;
    if (!Array.isArray(f.entries) || !f.entries.every(isEntry)) return undefined;
    return { version: f.version, generatedAt: f.generatedAt, entries: f.entries };
  } catch {
    return undefined;
  }
}

/** Returns undefined when the file is missing, unreadable or invalid. */
export async function readGrimoire(path: string): Promise<GrimoireFile | undefined> {
  try {
    return parseGrimoire(await readFile(path, 'utf8'));
  } catch {
    return undefined;
  }
}

export function findEntry(
  file: GrimoireFile,
  ecosystem: Ecosystem,
  normalizedName: string,
): GrimoireEntry | undefined {
  const hash = hashGhost(ecosystem, normalizedName);
  return file.entries.find((e) => e.hash === hash && e.ecosystem === ecosystem);
}

export function dateOnly(iso: string): string | undefined {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString().slice(0, 10);
}
