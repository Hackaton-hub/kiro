import type { CheckContext, PackageRef, Signal, SignalProvider } from '../types.js';
import { checkExistence, fixturePath, registryUrl } from '../seance/existenceChecker.js';
import type { ExistenceOptions } from '../seance/existenceChecker.js';
import { DEFAULT_GRIMOIRE_PATH, dateOnly, findEntry, readGrimoire } from '../seance/grimoireFile.js';

export interface LedgerProviderOptions {
  /** Path to a Grimoire file. Defaults to `grimoire/grimoire.json`. */
  grimoirePath?: string;
  /** Test hook: injected fetch and cache for the registry check. */
  existence?: ExistenceOptions;
}

// Not named `create...Provider`: the core smoke test treats every export ending in
// "Provider" as a ready-made SignalProvider instance.
//
// The existence checker only reports exists/absent, not the publication date, so
// this provider does not compare it with `firstAbsentAt`. A Grimoire entry means
// the name was absent when harvested; a name that exists now was therefore
// published after that absence.
export function ledgerProviderFactory(options: LedgerProviderOptions = {}): SignalProvider {
  const path = options.grimoirePath ?? DEFAULT_GRIMOIRE_PATH;
  return {
    organ: 'ledger',
    async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
      try {
        const file = await readGrimoire(path);
        if (file === undefined) return [];

        const entry = findEntry(file, ref.ecosystem, ref.normalizedName);
        if (entry === undefined) return [];

        const day = dateOnly(entry.firstAbsentAt);
        if (day === undefined) return [];

        const result = await checkExistence(ref, ctx, options.existence);
        if (!result.verified || !result.exists) return [];

        const observedAt = ctx.now.toISOString();
        const checkSource =
          ctx.offline && ctx.fixturesDir
            ? fixturePath(ctx.fixturesDir, ref.ecosystem, ref.normalizedName)
            : registryUrl(ref.ecosystem, ref.normalizedName);

        return [
          {
            id: 'ledger.absent_then_published',
            organ: 'ledger',
            strength: 'strong',
            summary: `The name ${ref.name} did not exist when we first checked, and someone has published it since.`,
            evidence: [
              {
                label: 'first absent',
                value: entry.firstAbsentAt,
                source: `seance:${day}`,
                observedAt,
              },
              {
                label: 'exists now',
                value: 'yes',
                source: checkSource,
                observedAt,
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

export const ledgerProvider: SignalProvider = ledgerProviderFactory();
