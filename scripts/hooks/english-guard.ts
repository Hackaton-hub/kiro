import { existsSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { PASS, isEntry, normalizePath, parseEvent, runMain, type HookResult } from './lib.js';

const FRENCH_WORDS = new Set(['le', 'la', 'les', 'des', 'est', 'pour', 'avec', 'une']);
const CODE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|css|html|ya?ml|sh|py)$/i;
const DOC_EXT = /\.(?:md|txt)$/i;
const MAX_BYTES = 512 * 1024;

// The language steering file quotes French on purpose. Add other French-by-design docs here.
const EXEMPT = ['.kiro/steering/langue.md'];

export function isGuardedPath(rel: string): boolean {
  if (rel.startsWith('..') || EXEMPT.includes(rel)) return false;
  if (/(^|\/)(node_modules|\.local|dist|coverage)\//.test(rel)) return false;
  return CODE_EXT.test(rel) || DOC_EXT.test(rel);
}

/** Text of the comments of a code file, one entry per line. */
export function extractComments(source: string): string[] {
  const out: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    const block = /\/\*+(.*?)\*\//.exec(line)?.[1];
    if (block !== undefined) out.push(block);
    const open = /^\s*(?:\/\*+|\*(?!\/))(.*)$/.exec(line)?.[1];
    if (open !== undefined) out.push(open);
    const slashes = /(?:^|[^:])\/\/(.*)$/.exec(line)?.[1];
    if (slashes !== undefined) out.push(slashes);
    const hash = /^\s*#(.*)$/.exec(line)?.[1];
    if (hash !== undefined) out.push(hash);
  }
  return out;
}

/** Text lines of a doc file, without fenced code blocks. */
export function extractProse(source: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) out.push(line);
  }
  return out;
}

/** A line looks French when it holds at least two different frequent French words. */
export function looksFrench(line: string): boolean {
  const found = new Set<string>();
  for (const word of line.toLowerCase().split(/[^a-zà-ÿ]+/)) {
    if (FRENCH_WORDS.has(word)) found.add(word);
  }
  return found.size >= 2;
}

export function findFrenchLine(source: string, isDoc: boolean): string | undefined {
  const lines = isDoc ? extractProse(source) : extractComments(source);
  return lines.find(looksFrench)?.trim();
}

function readSource(abs: string, fallback: string | undefined): string | undefined {
  try {
    if (existsSync(abs) && statSync(abs).size <= MAX_BYTES) return readFileSync(abs, 'utf8');
  } catch {
    // Fall through to the content sent by the tool.
  }
  return fallback;
}

export function runEnglishGuard(stdinText: string, cwd = process.cwd()): HookResult {
  const event = parseEvent(stdinText);
  if (event.path === undefined) return PASS;
  const abs = resolve(cwd, event.path);
  const rel = normalizePath(relative(cwd, abs));
  if (!isGuardedPath(rel)) return PASS;
  const source = readSource(abs, event.content);
  if (source === undefined) return PASS;
  const hit = findFrenchLine(source, DOC_EXT.test(rel));
  if (hit === undefined) return PASS;
  const sample = hit.length > 80 ? `${hit.slice(0, 77)}...` : hit;
  return {
    exitCode: 1,
    stderr: `ENGLISH GUARD · ${rel} seems to contain French: "${sample}". Repo files must be in English (see .kiro/steering/langue.md).`,
  };
}

if (isEntry(import.meta.url)) {
  void runMain((text) => runEnglishGuard(text), PASS);
}
