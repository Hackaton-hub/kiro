import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CheckContext, PackageRef, Signal, SignalProvider } from '../types.js';
import { fixturePath } from '../seance/existenceChecker.js';

export interface CutoffRow {
  model: string;
  provider: string;
  cutoff: string; // YYYY-MM
  source: string; // https URL on an official provider domain
}

// Resolved from this file, not from the working directory: `pnpm demo` and
// `pnpm demo:build` run inside packages/cli, where a relative "data/clock.json"
// does not exist and the Clock went silent. Same 4-level path as the Grimoire
// file, so it also holds inside the Vercel engine bundle.
export const DEFAULT_CLOCK_DATA_PATH = fileURLToPath(
  new URL('../../../../data/clock.json', import.meta.url),
);

const CUTOFF_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Last instant (UTC) of a `YYYY-MM` month, or undefined when the string is invalid. */
export function cutoffEnd(cutoff: string): Date | undefined {
  const match = CUTOFF_PATTERN.exec(cutoff);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]); // 1-based, so Date.UTC(year, month, 1) is the next month
  const start = new Date(0);
  start.setUTCFullYear(year, month, 1);
  start.setUTCHours(0, 0, 0, 0);
  return new Date(start.getTime() - 1);
}

/** Keeps only rows with four string fields and a valid `cutoff`. */
export function validRows(raw: unknown): CutoffRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: CutoffRow[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { model, provider, cutoff, source } = item as Record<string, unknown>;
    if (
      typeof model === 'string' &&
      typeof provider === 'string' &&
      typeof cutoff === 'string' &&
      typeof source === 'string' &&
      cutoffEnd(cutoff) !== undefined
    ) {
      rows.push({ model, provider, cutoff, source });
    }
  }
  return rows;
}

/** Exact model match, otherwise the most recent cutoff (first in file order on ties). Rows must be non-empty. */
export function selectRow(rows: readonly CutoffRow[], model: string | undefined): CutoffRow {
  if (model !== undefined) {
    const exact = rows.find((row) => row.model === model);
    if (exact !== undefined) return exact;
  }
  let best = rows[0] as CutoffRow;
  for (const row of rows) {
    // `YYYY-MM` strings sort correctly as text; strict `>` keeps the first on ties.
    if (row.cutoff > best.cutoff) best = row;
  }
  return best;
}

/** True when `created` is strictly later than the end of the row's cutoff month. */
export function isAfterCutoff(created: Date, row: CutoffRow): boolean {
  const end = cutoffEnd(row.cutoff);
  if (end === undefined) return false;
  return created.getTime() > end.getTime();
}

export function buildSignal(
  ref: PackageRef,
  ctx: CheckContext,
  row: CutoffRow,
  created: Date,
): Signal {
  const observedAt = ctx.now.toISOString();
  const createdIso = created.toISOString();
  const day = createdIso.slice(0, 10);
  // Same form as the Registry provider ("fixtures:registry/<file>"): never the absolute
  // fixture path, which would leak the local home folder into committed demo verdicts.
  const registrySource =
    ctx.fixturesDir !== undefined
      ? `fixtures:registry/${basename(fixturePath(ctx.fixturesDir, ref.ecosystem, ref.normalizedName))}`
      : `registry:${ref.ecosystem}/${ref.normalizedName}`;
  return {
    id: 'clock.born_after_cutoff',
    organ: 'clock',
    strength: 'weak',
    summary: `${ref.name} was created on ${day}, after the ${row.cutoff} training cutoff of ${row.model}.`,
    evidence: [
      { label: 'training cutoff', value: row.cutoff, source: row.source, observedAt },
      { label: 'first published', value: createdIso, source: registrySource, observedAt },
    ],
  };
}

/** Reads Clock_Data. Returns `[]` on any read, parse or shape problem. */
async function loadClockData(path: string): Promise<CutoffRow[]> {
  try {
    return validRows(JSON.parse(await readFile(path, 'utf8')) as unknown);
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Reads `time.created` from the registry fixture. Returns undefined when missing or unparseable. */
async function readCreationDate(ref: PackageRef, ctx: CheckContext): Promise<Date | undefined> {
  if (ctx.fixturesDir === undefined) return undefined;
  try {
    const doc: unknown = JSON.parse(
      await readFile(fixturePath(ctx.fixturesDir, ref.ecosystem, ref.normalizedName), 'utf8'),
    );
    if (!isRecord(doc)) return undefined;
    const body = doc['body'];
    const wrapped = isRecord(body) && isRecord(body['time']) ? body['time']['created'] : undefined;
    const raw = wrapped ?? (isRecord(doc['time']) ? doc['time']['created'] : undefined);
    if (typeof raw !== 'string') return undefined;
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? undefined : date;
  } catch {
    return undefined;
  }
}

export interface ClockProviderOptions {
  /** Path to the Clock_Data file. Defaults to `data/clock.json`. Test hook. */
  clockDataPath?: string;
}

// Local files only, no network call. Missing data yields no signal, never a favourable one.
export function clockProviderFactory(options: ClockProviderOptions = {}): SignalProvider {
  const path = options.clockDataPath ?? DEFAULT_CLOCK_DATA_PATH;
  return {
    organ: 'clock',
    async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
      try {
        if (ctx.fixturesDir === undefined) return [];
        const rows = await loadClockData(path);
        if (rows.length === 0) return [];
        const created = await readCreationDate(ref, ctx);
        if (created === undefined) return [];
        const row = selectRow(rows, ctx.model);
        if (!isAfterCutoff(created, row)) return [];
        return [buildSignal(ref, ctx, row, created)];
      } catch {
        return [];
      }
    },
  };
}

export const clockProvider: SignalProvider = clockProviderFactory();
