import type { LocalHarvestRecord } from './localStore.js';

export interface ModelSummary {
  model: string;
  prompts: number;
  extracted: number;
  ghosts: number;
  hallucinationRate: number;
}

export interface SummaryData {
  generatedAt: string;
  models: ModelSummary[];
}

/**
 * Counts distinct prompts and distinct names per model. Names are counted
 * once per (ecosystem, normalizedName), so ghosts can never exceed extracted.
 * The result holds numbers only, never a package name.
 */
export function buildSummary(
  records: readonly LocalHarvestRecord[],
  generatedAt: string = new Date().toISOString(),
): SummaryData {
  const byModel = new Map<string, { prompts: Set<string>; names: Map<string, boolean> }>();

  for (const r of records) {
    let acc = byModel.get(r.model);
    if (acc === undefined) {
      acc = { prompts: new Set(), names: new Map() };
      byModel.set(r.model, acc);
    }
    acc.prompts.add(r.promptId);
    const key = `${r.ecosystem}:${r.normalizedName}`;
    // A name is a ghost if any run confirmed it absent.
    acc.names.set(key, (acc.names.get(key) ?? false) || r.exists === false);
  }

  const models: ModelSummary[] = [...byModel.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([model, acc]) => {
      const extracted = acc.names.size;
      const ghosts = [...acc.names.values()].filter(Boolean).length;
      return {
        model,
        prompts: acc.prompts.size,
        extracted,
        ghosts,
        hallucinationRate: extracted === 0 ? 0 : ghosts / extracted,
      };
    });

  return { generatedAt, models };
}

export function renderSummaryMarkdown(data: SummaryData): string {
  const lines = [
    '# Seance summary',
    '',
    `Generated at ${data.generatedAt}.`,
    '',
    'Hallucination rate = ghosts / extracted names. No package name appears in this file.',
    '',
    '| Model | Prompts | Extracted names | Ghosts | Hallucination rate |',
    '|---|---|---|---|---|',
    ...data.models.map(
      (m) =>
        `| ${m.model} | ${m.prompts} | ${m.extracted} | ${m.ghosts} | ${(m.hallucinationRate * 100).toFixed(1)}% |`,
    ),
    '',
  ];
  return lines.join('\n');
}
