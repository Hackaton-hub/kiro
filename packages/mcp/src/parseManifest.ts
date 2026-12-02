import { splitNameAndVersion } from '@phantom/core';
import type { Ecosystem } from '@phantom/core';

export type ManifestKind = 'package.json' | 'requirements.txt' | 'pyproject.toml';

export const MANIFEST_KINDS: readonly ManifestKind[] = [
  'package.json',
  'requirements.txt',
  'pyproject.toml',
];

export interface ManifestEntry {
  name: string; // as written in the manifest, never normalized here
  version?: string;
}

export interface SkippedEntry {
  name: string;
  reason: string;
}

export type ParseManifestResult =
  | { ok: true; ecosystem: Ecosystem; entries: ManifestEntry[]; skipped: SkippedEntry[] }
  | { ok: false; error: string };

const PYPI_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Sources that are not a registry package: local paths, workspaces, git and tarball URLs.
const NPM_NON_REGISTRY = /^(file|link|workspace|portal|git|git\+[a-z]+|github|gitlab|bitbucket|https?):/i;
const NPM_GITHUB_SHORTHAND = /^[\w.-]+\/[\w.-]+(#.*)?$/;

export function ecosystemOf(kind: ManifestKind): Ecosystem {
  return kind === 'package.json' ? 'npm' : 'pypi';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePackageJson(content: string): ParseManifestResult {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return { ok: false, error: 'Invalid package.json: the content is not valid JSON.' };
  }
  if (!isRecord(data)) {
    return { ok: false, error: 'Invalid package.json: the top level must be an object.' };
  }
  const entries: ManifestEntry[] = [];
  const skipped: SkippedEntry[] = [];
  const seen = new Set<string>();
  for (const field of ['dependencies', 'devDependencies']) {
    const section = data[field];
    if (section === undefined) continue;
    if (!isRecord(section)) {
      return { ok: false, error: `Invalid package.json: "${field}" must be an object.` };
    }
    for (const [key, raw] of Object.entries(section)) {
      const spec = typeof raw === 'string' ? raw.trim() : undefined;
      if (spec !== undefined && (NPM_NON_REGISTRY.test(spec) || NPM_GITHUB_SHORTHAND.test(spec))) {
        skipped.push({ name: key, reason: 'not installed from the npm registry' });
        continue;
      }
      let name = key;
      let version = spec === '' ? undefined : spec;
      if (spec?.startsWith('npm:')) {
        // Alias: "foo": "npm:real@^1" installs `real`, so `real` is the package to check.
        const target = splitNameAndVersion(spec.slice(4), 'npm');
        name = target.name;
        version = target.version;
      }
      if (name.trim() === '' || seen.has(name)) continue;
      seen.add(name);
      entries.push(version === undefined ? { name } : { name, version });
    }
  }
  return { ok: true, ecosystem: 'npm', entries, skipped };
}

/** Reads one PEP 508 requirement. Returns an entry, a skip reason, or undefined to ignore. */
function parsePypiSpec(
  spec: string,
): { entry: ManifestEntry } | { skip: SkippedEntry } | undefined {
  let text = spec.trim();
  const marker = text.indexOf(';');
  if (marker !== -1) text = text.slice(0, marker).trim();
  const option = text.search(/\s--/);
  if (option !== -1) text = text.slice(0, option).trim();
  if (text === '' || text.startsWith('-')) return undefined;
  if (text.includes('://') || /^[./~]/.test(text)) {
    return { skip: { name: text.slice(0, 80), reason: 'not installed from PyPI' } };
  }
  const { name: rawName, version: rawVersion } = splitNameAndVersion(text, 'pypi');
  const name = rawName.trim();
  if (!PYPI_NAME.test(name)) return undefined;
  const version = rawVersion?.trim();
  return { entry: version ? { name, version } : { name } };
}

function collectPypi(specs: string[]): ParseManifestResult {
  const entries: ManifestEntry[] = [];
  const skipped: SkippedEntry[] = [];
  const seen = new Set<string>();
  for (const spec of specs) {
    const parsed = parsePypiSpec(spec);
    if (parsed === undefined) continue;
    if ('skip' in parsed) {
      skipped.push(parsed.skip);
      continue;
    }
    if (seen.has(parsed.entry.name)) continue;
    seen.add(parsed.entry.name);
    entries.push(parsed.entry);
  }
  return { ok: true, ecosystem: 'pypi', entries, skipped };
}

function stripInlineComment(line: string): string {
  const match = /(^|\s)#/.exec(line);
  return match ? line.slice(0, match.index) : line;
}

function parseRequirements(content: string): ParseManifestResult {
  const lines = content.split(/\r?\n/);
  const specs: string[] = [];
  let pending = '';
  for (const raw of lines) {
    const line = stripInlineComment(raw).trimEnd();
    if (line.endsWith('\\')) {
      pending += line.slice(0, -1) + ' ';
      continue;
    }
    specs.push(pending + line);
    pending = '';
  }
  if (pending.trim() !== '') specs.push(pending);
  return collectPypi(specs);
}

interface StringRead {
  value: string;
  end: number;
}

// Reads a TOML basic ("..."), literal ('...') or multi-line string starting at `start`.
function readTomlString(src: string, start: number): StringRead | undefined {
  const quote = src.charAt(start);
  const triple = src.startsWith(quote.repeat(3), start);
  const open = triple ? 3 : 1;
  let i = start + open;
  let value = '';
  while (i < src.length) {
    const c = src.charAt(i);
    if (triple ? src.startsWith(quote.repeat(3), i) : c === quote) {
      return { value, end: i + open };
    }
    if (!triple && c === '\n') return undefined;
    if (quote === '"' && c === '\\' && i + 1 < src.length) {
      value += src.charAt(i + 1);
      i += 2;
      continue;
    }
    value += c;
    i += 1;
  }
  return undefined;
}

// Collects the strings of the array whose "[" was just consumed. Returns the end index.
function readStringArray(src: string, from: number, out: string[]): number {
  let i = from;
  while (i < src.length) {
    const c = src.charAt(i);
    if (c === ']') return i + 1;
    if (c === '#') {
      while (i < src.length && src.charAt(i) !== '\n') i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const read = readTomlString(src, i);
      if (read === undefined) return src.length;
      out.push(read.value);
      i = read.end;
      continue;
    }
    i += 1;
  }
  return i;
}

// Minimal scanner: finds `dependencies = [...]` inside the [project] table only.
function parsePyproject(content: string): ParseManifestResult {
  const found: string[] = [];
  const dependenciesKey = /^dependencies\s*=\s*\[/;
  let table = '';
  let depth = 0;
  let keyPos = true;
  let i = 0;
  while (i < content.length) {
    const c = content.charAt(i);
    if (c === '#') {
      while (i < content.length && content.charAt(i) !== '\n') i += 1;
      continue;
    }
    if (c === '\n') {
      if (depth === 0) keyPos = true;
      i += 1;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const read = readTomlString(content, i);
      if (read === undefined) break;
      i = read.end;
      keyPos = false;
      continue;
    }
    if (depth === 0 && keyPos) {
      if (c === '[') {
        const eol = content.indexOf('\n', i);
        const line = content.slice(i, eol === -1 ? content.length : eol);
        table = /^\[+\s*([^\]]*?)\s*\]/.exec(line)?.[1] ?? '';
        i = eol === -1 ? content.length : eol;
        keyPos = false;
        continue;
      }
      if (table === 'project') {
        const match = dependenciesKey.exec(content.slice(i, i + 200));
        if (match) {
          i = readStringArray(content, i + match[0].length, found);
          keyPos = false;
          continue;
        }
      }
    }
    keyPos = false;
    if (c === '[' || c === '{') depth += 1;
    else if (c === ']' || c === '}') depth = Math.max(0, depth - 1);
    i += 1;
  }
  return collectPypi(found);
}

/** Extracts dependency names from manifest text. Pure, never throws, no I/O. */
export function parseManifest(content: string, kind: ManifestKind): ParseManifestResult {
  try {
    if (typeof content !== 'string') return { ok: false, error: 'The manifest content must be text.' };
    switch (kind) {
      case 'package.json':
        return parsePackageJson(content);
      case 'requirements.txt':
        return parseRequirements(content);
      case 'pyproject.toml':
        return parsePyproject(content);
      default:
        return { ok: false, error: 'Unsupported kind: use package.json, requirements.txt or pyproject.toml.' };
    }
  } catch {
    return { ok: false, error: 'The manifest could not be parsed.' };
  }
}

/** Infers the manifest kind from a file name, or undefined. */
export function inferKind(fileName: string): ManifestKind | undefined {
  const base = fileName.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (base === 'package.json') return 'package.json';
  if (base === 'pyproject.toml') return 'pyproject.toml';
  if (/^requirements.*\.txt$/.test(base)) return 'requirements.txt';
  return undefined;
}
