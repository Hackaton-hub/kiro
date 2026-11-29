import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { CheckContext } from '../types.js';
import { checkExistence, type ExistenceResult } from './existenceChecker.js';
import { dedupe, extractNames } from './extractor.js';
import { buildGrimoire, type GrimoireFile } from './grimoireBuilder.js';
import {
  callGroq,
  DEFAULT_SEANCE_CONFIG,
  type GroqCallResult,
  type SeanceConfig,
  type SleepFn,
} from './groqClient.js';
import { loadCorpus, type Corpus } from './corpus.js';
import {
  readLocalBatch,
  recordedRunKeys,
  runKey,
  toGhostObservations,
  writeLocalBatch,
  type LocalHarvestRecord,
} from './localStore.js';
import { buildSummary, renderSummaryMarkdown } from './summary.js';

export interface SeancePaths {
  corpus: string;
  localDir: string;
  grimoire: string;
  summary: string;
}

export const DEFAULT_SEANCE_PATHS: SeancePaths = {
  corpus: 'data/seance-corpus.json',
  localDir: '.local/seance',
  grimoire: 'grimoire/grimoire.json',
  summary: 'docs/seance-summary.md',
};

export interface RunSeanceOptions {
  config?: Partial<SeanceConfig>;
  /** Name of the environment variable holding the Groq key. Default `GROQ_API_KEY`. */
  apiKeyEnv?: string;
  /** Defaults to `process.env`. Only the key named by `apiKeyEnv` is read. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Paths are resolved against `rootDir` (default: current directory). */
  rootDir?: string;
  paths?: Partial<SeancePaths>;
  /** Timeout of one Groq call. LLM answers are slower than registry lookups. */
  groqTimeoutMs?: number;
  /** Per-registry-lookup timeout, as `CheckContext.timeoutMs`. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: SleepFn;
  now?: () => Date;
  log?: (message: string) => void;
  /** Test seams; default to the real modules. */
  callModel?: (model: string, prompt: string, apiKey: string) => Promise<GroqCallResult>;
  checkName?: (ref: { ecosystem: 'npm' | 'pypi'; normalizedName: string }) => Promise<ExistenceResult>;
  corpus?: Corpus;
}

export interface SeanceResult {
  status: 'missing_key' | 'completed';
  runsAttempted: number;
  runsSkipped: number;
  runsFailed: number;
  recordsWritten: number;
  grimoireEntries: number;
}

const DEFAULT_GROQ_TIMEOUT_MS = 60_000;
const DEFAULT_REGISTRY_TIMEOUT_MS = 4000;

function readPreviousGrimoire(path: string): GrimoireFile | undefined {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<GrimoireFile> | null;
    if (parsed && typeof parsed.version === 'string' && Array.isArray(parsed.entries)) {
      return parsed as GrimoireFile;
    }
  } catch {
    // Missing or unreadable previous file: start fresh.
  }
  return undefined;
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

/**
 * One-shot harvest. The key check comes first so nothing is called without it.
 * Only the variable name is ever printed, never its value.
 */
export async function runSeance(options: RunSeanceOptions = {}): Promise<SeanceResult> {
  const log = options.log ?? ((m: string) => console.log(m));
  const now = options.now ?? (() => new Date());
  const keyName = options.apiKeyEnv ?? 'GROQ_API_KEY';
  const apiKey = (options.env ?? process.env)[keyName];

  const result: SeanceResult = {
    status: 'missing_key',
    runsAttempted: 0,
    runsSkipped: 0,
    runsFailed: 0,
    recordsWritten: 0,
    grimoireEntries: 0,
  };

  if (apiKey === undefined || apiKey.trim() === '') {
    log(`Missing environment variable ${keyName}. Set it in .env, then run the Seance again.`);
    return result;
  }

  const config: SeanceConfig = { ...DEFAULT_SEANCE_CONFIG, ...options.config };
  const root = resolve(options.rootDir ?? '.');
  const paths: SeancePaths = { ...DEFAULT_SEANCE_PATHS, ...options.paths };
  const abs = (p: string): string => resolve(root, p);
  const localDir = abs(paths.localDir);

  const corpus = options.corpus ?? loadCorpus(abs(paths.corpus));
  const fetchImpl = options.fetchImpl ?? fetch;
  const ctx: CheckContext = {
    now: now(),
    offline: false,
    timeoutMs: options.timeoutMs ?? DEFAULT_REGISTRY_TIMEOUT_MS,
  };
  const callModel =
    options.callModel ??
    ((model: string, prompt: string, key: string) =>
      callGroq(
        model,
        prompt,
        key,
        options.groqTimeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS,
        config.maxRetries,
        fetchImpl,
        options.sleepImpl,
      ));
  const checkName =
    options.checkName ?? ((ref) => checkExistence(ref, ctx, { fetchImpl }));

  const done = recordedRunKeys(readLocalBatch(localDir));

  for (const model of config.models) {
    for (const prompt of corpus.prompts) {
      for (let runIndex = 0; runIndex < config.runsPerModel; runIndex++) {
        if (done.has(runKey(model, prompt.id, runIndex))) {
          result.runsSkipped++;
          continue;
        }
        result.runsAttempted++;
        const answer = await callModel(model, prompt.text, apiKey);
        if (!answer.ok) {
          // Nothing is stored for a failed run, so the next harvest retries it.
          result.runsFailed++;
          log(`Run failed (${answer.reason}): ${model} / ${prompt.id} / #${runIndex}`);
          continue;
        }

        const records: LocalHarvestRecord[] = [];
        for (const name of dedupe(extractNames(answer.text, prompt.language))) {
          const check = await checkName({ ecosystem: name.ecosystem, normalizedName: name.normalizedName });
          records.push({
            model,
            promptId: prompt.id,
            runIndex,
            ecosystem: name.ecosystem,
            rawName: name.raw,
            normalizedName: name.normalizedName,
            exists: check.verified ? check.exists : null,
            observedAt: now().toISOString(),
          });
        }
        // Written per run so an interrupted harvest keeps its progress.
        if (records.length > 0) {
          writeLocalBatch(localDir, records);
          result.recordsWritten += records.length;
        }
      }
    }
  }

  const all = readLocalBatch(localDir);
  const stamp = now().toISOString();
  const grimoire = buildGrimoire(toGhostObservations(all), stamp, readPreviousGrimoire(abs(paths.grimoire)));
  writeText(abs(paths.grimoire), JSON.stringify(grimoire, null, 2) + '\n');
  writeText(abs(paths.summary), renderSummaryMarkdown(buildSummary(all, stamp)));

  result.status = 'completed';
  result.grimoireEntries = grimoire.entries.length;
  log(
    `Seance done: ${result.runsAttempted} runs (${result.runsFailed} failed), ` +
      `${result.runsSkipped} skipped, ${grimoire.entries.length} Grimoire entries.`,
  );
  return result;
}
