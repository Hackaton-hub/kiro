import type { CheckContext, PackageRef, Signal, SignalProvider } from '../types.js';
import type { GrimoireEntry, GrimoireFile } from '../seance/grimoireBuilder.js';
import { DEFAULT_GRIMOIRE_PATH, dateOnly, findEntry, readGrimoire } from '../seance/grimoireFile.js';

export { DEFAULT_GRIMOIRE_PATH };

export interface GrimoireProviderOptions {
  /** Path to a Grimoire file. Defaults to `grimoire/grimoire.json`. */
  path?: string;
}

/**
 * The Grimoire file does not store how many models were harvested, so M is the
 * number of distinct models seen across all entries (never less than the
 * matched entry's own model count).
 */
function harvestedModelCount(file: GrimoireFile, entry: GrimoireEntry): number {
  const all = new Set<string>();
  for (const e of file.entries) for (const m of e.models) all.add(m);
  return Math.max(all.size, entry.models.length);
}

// Not named `create...Provider`: the core smoke test treats every export ending in
// "Provider" as a ready-made SignalProvider instance.
export function grimoireProviderFactory(options: GrimoireProviderOptions = {}): SignalProvider {
  const path = options.path ?? DEFAULT_GRIMOIRE_PATH;
  return {
    organ: 'grimoire',
    async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
      try {
        const file = await readGrimoire(path);
        if (file === undefined) return [];

        const entry = findEntry(file, ref.ecosystem, ref.normalizedName);
        if (entry === undefined) return [];

        const day = dateOnly(file.generatedAt);
        if (day === undefined) return [];

        const total = harvestedModelCount(file, entry);
        return [
          {
            id: 'grimoire.known_ghost',
            organ: 'grimoire',
            strength: 'strong',
            summary: `AI models have invented the name ${ref.name} before, and it is not a real package.`,
            evidence: [
              {
                label: 'invented by',
                value: `${entry.models.length}/${total} models`,
                source: `seance:${day}`,
                observedAt: ctx.now.toISOString(),
              },
            ],
          },
        ];
      } catch {
        return [];
      }
    },
  };
}

export const grimoireProvider: SignalProvider = grimoireProviderFactory();
