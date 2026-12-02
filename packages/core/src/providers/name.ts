import { createHash } from 'node:crypto';
import popularNpm from '../../../../data/popular-npm.json';
import popularPypi from '../../../../data/popular-pypi.json';
import knownConfusions from '../../../../data/known-confusions.json';
import type { CheckContext, PackageRef, Signal, SignalProvider } from '../types.js';

export interface NameData {
  popular: { npm: string[]; pypi: string[] };
  /** sha256(ecosystem:normalizedName) in lowercase hex -> real package */
  confusions: Record<string, string>;
}

const CONFUSIONS_SOURCE = 'data/known-confusions.json';

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns the data when it has the expected shape, else undefined. */
export function parseNameData(data: unknown): NameData | undefined {
  if (!isPlainObject(data)) return undefined;
  const { popular, confusions } = data;
  if (!isPlainObject(popular) || !isPlainObject(confusions)) return undefined;
  if (!isStringArray(popular.npm) || !isStringArray(popular.pypi)) return undefined;
  if (!Object.values(confusions).every((v) => typeof v === 'string')) return undefined;
  return {
    popular: { npm: popular.npm, pypi: popular.pypi },
    confusions: confusions as Record<string, string>,
  };
}

/**
 * Edit distance between a and b. Returns max + 1 as soon as the distance is
 * known to exceed max.
 */
export function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      row.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    prev = row;
  }
  return Math.min(prev[b.length]!, max + 1);
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function lookalikeSignal(
  ref: PackageRef,
  ctx: CheckContext,
  match: string,
  source: string,
): Signal {
  return {
    id: 'name.lookalike',
    organ: 'name',
    strength: 'strong',
    summary: `The name ${ref.normalizedName} looks like the real package ${match}.`,
    evidence: [
      {
        label: 'suggested alternative',
        value: match,
        source,
        observedAt: ctx.now.toISOString(),
      },
    ],
  };
}

function findClosest(name: string, list: string[]): string | undefined {
  const maxDistance = name.length >= 8 ? 2 : name.length >= 4 ? 1 : 0;
  if (maxDistance === 0) return undefined;
  let best: string | undefined;
  let bestDistance = maxDistance + 1;
  for (const candidate of list) {
    const d = levenshtein(name, candidate, maxDistance);
    // Strict comparison keeps the first candidate in list order on ties.
    if (d >= 1 && d < bestDistance) {
      best = candidate;
      bestDistance = d;
      if (d === 1) break;
    }
  }
  return best;
}

export function createNameProvider(data: unknown): SignalProvider {
  const parsed = parseNameData(data);
  return {
    organ: 'name',
    async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
      try {
        if (!parsed) return [];
        const list = parsed.popular[ref.ecosystem];
        if (!list) return [];
        const name = ref.normalizedName;
        if (list.includes(name)) return [];

        const key = sha256Hex(`${ref.ecosystem}:${name}`);
        const confused = Object.prototype.hasOwnProperty.call(parsed.confusions, key)
          ? parsed.confusions[key]
          : undefined;
        if (typeof confused === 'string') {
          return [lookalikeSignal(ref, ctx, confused, CONFUSIONS_SOURCE)];
        }

        const closest = findClosest(name, list);
        if (closest === undefined) return [];
        return [lookalikeSignal(ref, ctx, closest, `data/popular-${ref.ecosystem}.json`)];
      } catch {
        return [];
      }
    },
  };
}

export const nameProvider: SignalProvider = createNameProvider({
  popular: { npm: popularNpm, pypi: popularPypi },
  confusions: knownConfusions,
});
