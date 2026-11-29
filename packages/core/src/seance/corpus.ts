import { readFileSync } from 'node:fs';

export interface CorpusPrompt {
  id: string;
  language: 'python' | 'javascript';
  domain: string;
  text: string;
}

export interface Corpus {
  version: string;
  prompts: CorpusPrompt[];
}

export const MIN_PROMPTS = 90;
export const MAX_PROMPTS = 110;

const LANGUAGES: ReadonlySet<string> = new Set(['python', 'javascript']);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validatePrompt(value: unknown, index: number): CorpusPrompt {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`Corpus prompt #${index} is not an object`);
  }
  const p = value as Record<string, unknown>;
  if (!isNonEmptyString(p.id)) throw new Error(`Corpus prompt #${index} has no id`);
  if (typeof p.language !== 'string' || !LANGUAGES.has(p.language)) {
    throw new Error(`Corpus prompt "${p.id}" has an invalid language`);
  }
  if (!isNonEmptyString(p.domain)) throw new Error(`Corpus prompt "${p.id}" has no domain`);
  if (!isNonEmptyString(p.text)) throw new Error(`Corpus prompt "${p.id}" has no text`);
  return { id: p.id, language: p.language as CorpusPrompt['language'], domain: p.domain, text: p.text };
}

/** Validates already-parsed JSON as a Corpus. Throws a descriptive Error when invalid. */
export function parseCorpus(data: unknown): Corpus {
  if (typeof data !== 'object' || data === null) throw new Error('Corpus must be a JSON object');
  const c = data as Record<string, unknown>;
  if (!isNonEmptyString(c.version)) throw new Error('Corpus is missing a version');
  if (!Array.isArray(c.prompts)) throw new Error('Corpus is missing a prompts array');
  if (c.prompts.length < MIN_PROMPTS || c.prompts.length > MAX_PROMPTS) {
    throw new Error(`Corpus must contain ${MIN_PROMPTS} to ${MAX_PROMPTS} prompts, found ${c.prompts.length}`);
  }
  const prompts = c.prompts.map(validatePrompt);
  const ids = new Set<string>();
  for (const p of prompts) {
    if (ids.has(p.id)) throw new Error(`Duplicate corpus prompt id "${p.id}"`);
    ids.add(p.id);
  }
  return { version: c.version, prompts };
}

/** Reads and validates the corpus JSON file at `path`. */
export function loadCorpus(path: string): Corpus {
  return parseCorpus(JSON.parse(readFileSync(path, 'utf8')) as unknown);
}
