import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type {
  CheckContext,
  PackageRef,
  Signal,
  SignalId,
  SignalProvider,
  Strength,
} from '../types.js';

export interface FileEntry {
  path: string;
  text: string;
  magicNumber?: 'ELF' | 'PE' | 'MACHO';
}

// Limits keep static analysis bounded and safe against hostile archives.
export const MAX_FILES = 2000;
export const MAX_FILE_BYTES = 1_000_000;
export const MAX_ARCHIVE_BYTES = 20_000_000;
export const MAX_DECOMPRESSED_BYTES = 100_000_000;
export const MAX_ARCHIVE_ENTRIES = 5000;
export const MAX_EVIDENCE_ITEMS = 10;
export const MAX_OBFUSCATED_LINE_LENGTH = 2000;

export const SIGNAL_STRENGTH: Record<Extract<SignalId, `eye.${string}`>, Strength> = {
  'eye.secret_access': 'decisive',
  'eye.install_script': 'strong',
  'eye.network': 'strong',
  'eye.obfuscation': 'strong',
  'eye.unexpected_binary': 'weak',
};

type LexState = 'code' | 'single' | 'double' | 'template' | 'line' | 'block' | 'regex';

const REGEX_PRECEDING_CHARS = '(,=:[!&|?{};+-*%<>~^';
const REGEX_PRECEDING_WORDS = new Set([
  'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await',
]);

// Decides whether a "/" starts a regex literal, from the text emitted so far.
// Comments are already blanked in `emitted`, so they are skipped like whitespace.
function startsRegex(emitted: string[]): boolean {
  let end = emitted.length - 1;
  while (end >= 0 && /\s/.test(emitted[end] as string)) end -= 1;
  if (end < 0) return true;
  const last = emitted[end] as string;
  if (REGEX_PRECEDING_CHARS.includes(last)) return true;
  let start = end;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(emitted[start] as string)) start -= 1;
  if (start === end) return false;
  return REGEX_PRECEDING_WORDS.has(emitted.slice(start + 1, end + 1).join(''));
}

// Blanks out comments so detectors do not match text a human never runs.
// Output has the same length and the same newlines as the input, so line numbers stay valid.
// Limitation: a "/" after ")" or "]" is always read as a division, and `${}` nesting inside
// templates is not tracked. That can only miss a detection on one line, never produce a
// favourable result.
export function stripComments(source: string): string {
  const out: string[] = [];
  let state: LexState = 'code';
  let inClass = false;
  let i = 0;
  while (i < source.length) {
    const ch = source[i] as string;
    const next = source[i + 1];
    switch (state) {
      case 'code':
        if (ch === '/' && next === '/') {
          state = 'line';
          out.push(' ', ' ');
          i += 2;
          continue;
        }
        if (ch === '/' && next === '*') {
          state = 'block';
          out.push(' ', ' ');
          i += 2;
          continue;
        }
        if (ch === '/' && startsRegex(out)) state = 'regex';
        else if (ch === "'") state = 'single';
        else if (ch === '"') state = 'double';
        else if (ch === '`') state = 'template';
        out.push(ch);
        i += 1;
        break;
      case 'single':
      case 'double':
      case 'template': {
        if (ch === '\\' && next !== undefined) {
          // Copy the escaped character as-is so an escaped quote does not end the string.
          out.push(ch, next);
          i += 2;
          continue;
        }
        const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
        // Single and double quoted strings cannot span lines: recover at the newline.
        if (ch === quote || (ch === '\n' && state !== 'template')) state = 'code';
        out.push(ch);
        i += 1;
        break;
      }
      case 'regex':
        if (ch === '\\' && next !== undefined && next !== '\n') {
          out.push(ch, next);
          i += 2;
          continue;
        }
        if (ch === '\n') {
          state = 'code';
          inClass = false;
        } else if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) state = 'code';
        out.push(ch);
        i += 1;
        break;
      case 'line':
        if (ch === '\n') {
          state = 'code';
          out.push(ch);
        } else {
          out.push(' ');
        }
        i += 1;
        break;
      case 'block':
        if (ch === '*' && next === '/') {
          state = 'code';
          out.push(' ', ' ');
          i += 2;
          continue;
        }
        out.push(ch === '\n' ? '\n' : ' ');
        i += 1;
        break;
    }
  }
  return out.join('');
}

const INSTALL_SCRIPT_KEYS = ['preinstall', 'install', 'postinstall'] as const;

// 1-based line of `"key":` in the raw text, searched after the "scripts" key when present
// so a dependency with the same name is not picked up. Falls back to line 1.
function findKeyLine(raw: string, key: string): number {
  const scriptsAt = raw.search(/"scripts"\s*:/);
  const keyPattern = new RegExp(`"${key}"\\s*:`, 'g');
  keyPattern.lastIndex = Math.max(scriptsAt, 0);
  const match = keyPattern.exec(raw);
  if (!match) return 1;
  let line = 1;
  for (let i = 0; i < match.index; i += 1) {
    if (raw[i] === '\n') line += 1;
  }
  return line;
}

const MAX_EVIDENCE_TEXT = 200;

function isUnsafeChar(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    // Invisible and direction-changing characters (Trojan Source).
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

// Evidence is printed in a terminal by the hook, so package-controlled text must not carry
// control or direction-changing characters and must stay short. Truncating first avoids
// walking a huge string.
function safeEvidenceText(text: string): string {
  let cleaned = '';
  let count = 0;
  let truncated = false;
  for (const ch of text) {
    if (count === MAX_EVIDENCE_TEXT) {
      truncated = true;
      break;
    }
    cleaned += isUnsafeChar(ch.codePointAt(0) as number) ? ' ' : ch;
    count += 1;
  }
  return truncated ? `${cleaned}…` : cleaned;
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] as string}`;
}

// Emits one signal for the whole package, with a script/location evidence pair per hook.
function detectInstallScript(files: FileEntry[], now: Date): Signal[] {
  const file = files.find((f) => f.path === 'package.json');
  if (!file) return [];
  let scripts: unknown;
  try {
    const parsed: unknown = JSON.parse(file.text);
    if (typeof parsed !== 'object' || parsed === null) return [];
    scripts = (parsed as Record<string, unknown>)['scripts'];
  } catch {
    return [];
  }
  if (typeof scripts !== 'object' || scripts === null) return [];
  const table = scripts as Record<string, unknown>;
  const observedAt = now.toISOString();
  const found: string[] = [];
  const evidence: Signal['evidence'] = [];
  for (const key of INSTALL_SCRIPT_KEYS) {
    const command = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
    if (typeof command !== 'string' || command === '') continue;
    found.push(key);
    evidence.push(
      { label: 'script', value: safeEvidenceText(command), source: 'package.json', observedAt },
      {
        label: 'location',
        value: `package.json:${findKeyLine(file.text, key)}`,
        source: 'package.json',
        observedAt,
      },
    );
  }
  if (found.length === 0) return [];
  return [
    {
      id: 'eye.install_script',
      organ: 'eye',
      strength: SIGNAL_STRENGTH['eye.install_script'],
      summary: `This package runs ${found.length === 1 ? 'a ' : ''}${joinWords(found)} ${found.length === 1 ? 'script' : 'scripts'} when it is installed.`,
      evidence,
    },
  ];
}

const JS_EXTENSION = /\.(?:js|cjs|mjs)$/i;
const NET_MODULES = '(?:node:)?(?:http|https|net|dns)';

// A URL only counts when it is passed to a call or `new URL(...)`, so a bare assignment
// or a comment (already blanked) never matches.
const NETWORK_PATTERNS: RegExp[] = [
  new RegExp(`\\brequire\\s*\\(\\s*['"\`]${NET_MODULES}['"\`]\\s*\\)`),
  new RegExp(`\\bimport\\s*\\(\\s*['"\`]${NET_MODULES}['"\`]\\s*\\)`),
  new RegExp(`\\bfrom\\s*['"\`]${NET_MODULES}['"\`]`),
  new RegExp(`\\bimport\\s*['"\`]${NET_MODULES}['"\`]`),
  /(?<![\w$.])fetch\s*\(/,
  /\bhttps?\.(?:get|request)\s*\(/,
  /(?<![\w$.])request\s*\(/,
  // A URL literal alone is not network access: console.log('https://…') in an install
  // banner must not count. Network calls are caught by the patterns above; here only new URL.
  /\bnew\s+URL\s*\(\s*['"`]https?:\/\//,
];

// Emits one signal for the whole package, with one path:line evidence item per matching line.
function detectNetwork(files: FileEntry[], now: Date): Signal[] {
  const observedAt = now.toISOString();
  const evidence: Signal['evidence'] = [];
  for (const file of files) {
    if (!JS_EXTENSION.test(file.path)) continue;
    const lines = stripComments(file.text).split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      if (evidence.length >= MAX_EVIDENCE_ITEMS) break;
      const line = lines[index] as string;
      if (!NETWORK_PATTERNS.some((pattern) => pattern.test(line))) continue;
      evidence.push({
        label: 'network access',
        value: `${safeEvidenceText(file.path)}:${index + 1}`,
        source: safeEvidenceText(file.path),
        observedAt,
      });
    }
    if (evidence.length >= MAX_EVIDENCE_ITEMS) break;
  }
  if (evidence.length === 0) return [];
  return [
    {
      id: 'eye.network',
      organ: 'eye',
      strength: SIGNAL_STRENGTH['eye.network'],
      summary: 'This package contains code that can reach the network.',
      evidence,
    },
  ];
}

// A normalized name is used as a folder name, so it must not be able to leave the
// `eye/` fixtures folder: no parent segments, no path separators, no NUL, not empty.
function isSafeFixtureName(name: string): boolean {
  return name !== '' && !name.includes('..') && !/[\\/\0]/.test(name);
}

// Resolves `<fixturesDir>/eye/<normalizedName>/`. Returns undefined when there is no
// fixtures dir, the name is unsafe, or the folder is missing or not a plain directory.
async function resolveFixtureDir(
  fixturesDir: string | undefined,
  normalizedName: string,
): Promise<string | undefined> {
  if (fixturesDir === undefined || fixturesDir === '') return undefined;
  if (!isSafeFixtureName(normalizedName)) return undefined;
  const root = resolve(fixturesDir, 'eye');
  const dir = resolve(root, normalizedName);
  if (dirname(dir) !== root) return undefined;
  try {
    // lstat: a symlinked package folder is never followed.
    const info = await lstat(dir);
    return info.isDirectory() ? dir : undefined;
  } catch {
    return undefined;
  }
}

// Reads one regular file as strict UTF-8 text. Returns undefined when the file is a
// symlink or not a regular file, is too big, is not valid UTF-8, or cannot be read.
async function readTextFile(file: string): Promise<string | undefined> {
  try {
    // lstat before reading: a symlink swapped in after readdir is still never followed.
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return undefined;
    const bytes = await readFile(file);
    if (bytes.length > MAX_FILE_BYTES) return undefined;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

// Depth-first walk in a stable (sorted) order so results are reproducible.
// Symlinks are skipped, never followed. Stops once MAX_FILES files are collected
// or `isExpired` reports the time limit has passed (checked before each entry).
async function walkFolder(
  root: string,
  current: string,
  out: FileEntry[],
  isExpired: () => boolean,
): Promise<void> {
  if (isExpired()) return;
  let entries: Dirent[];
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (out.length >= MAX_FILES || isExpired()) return;
    if (entry.isSymbolicLink()) continue;
    const full = join(current, entry.name);
    if (entry.isDirectory()) {
      await walkFolder(root, full, out, isExpired);
    } else if (entry.isFile()) {
      const text = await readTextFile(full);
      if (text === undefined) continue;
      out.push({ path: relative(root, full).split(sep).join('/'), text });
    }
  }
}

// Reads the text files of a fixture package. Files are only read, never executed or imported.
export async function readFixtureFiles(
  fixturesDir: string | undefined,
  normalizedName: string,
  timeoutMs: number,
): Promise<FileEntry[]> {
  const startedAt = Date.now();
  // On expiry the walk stops and the files read so far are returned (partial analysis).
  const isExpired = (): boolean => Date.now() - startedAt >= timeoutMs;
  const dir = await resolveFixtureDir(fixturesDir, normalizedName);
  if (dir === undefined) return [];
  const files: FileEntry[] = [];
  await walkFolder(dir, dir, files, isExpired);
  return files;
}

export function scanFiles(files: FileEntry[], now: Date): Signal[] {
  return [...detectInstallScript(files, now), ...detectNetwork(files, now)];
}

export const eyeProvider: SignalProvider = {
  organ: 'eye',
  async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
    try {
      // Online archive reading arrives in Milestone 3; until then nothing is analysed online.
      if (!ctx.offline) return [];
      const files = await readFixtureFiles(ctx.fixturesDir, ref.normalizedName, ctx.timeoutMs);
      return scanFiles(files, ctx.now);
    } catch {
      return [];
    }
  },
};
