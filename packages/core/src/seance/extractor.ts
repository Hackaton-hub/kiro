import { normalize } from '../normalize.js';
import type { Ecosystem } from '../types.js';

export interface ExtractedName {
  ecosystem: Ecosystem;
  /** Package name as found in the response (after the Import_Table mapping). */
  raw: string;
  /** Output of `normalize(ecosystem, raw)`; the key used for deduplication. */
  normalizedName: string;
}

type Language = 'python' | 'javascript';

/** Python import name -> PyPI package name, when the two differ. */
export const IMPORT_TABLE: Readonly<Record<string, string>> = {
  sklearn: 'scikit-learn',
  cv2: 'opencv-python',
  PIL: 'pillow',
  yaml: 'pyyaml',
  bs4: 'beautifulsoup4',
  dateutil: 'python-dateutil',
  dotenv: 'python-dotenv',
  jwt: 'pyjwt',
  serial: 'pyserial',
  skimage: 'scikit-image',
  attr: 'attrs',
  OpenSSL: 'pyopenssl',
  Crypto: 'pycryptodome',
  git: 'gitpython',
  magic: 'python-magic',
  docx: 'python-docx',
  pptx: 'python-pptx',
  fitz: 'pymupdf',
  usb: 'pyusb',
  zmq: 'pyzmq',
  google: 'protobuf',
};

const PYTHON_BUILTINS: ReadonlySet<string> = new Set([
  '__future__', 'abc', 'argparse', 'array', 'ast', 'asyncio', 'base64', 'binascii', 'bisect',
  'builtins', 'bz2', 'calendar', 'cmath', 'collections', 'concurrent', 'configparser',
  'contextlib', 'copy', 'csv', 'ctypes', 'dataclasses', 'datetime', 'decimal', 'difflib',
  'email', 'enum', 'errno', 'fnmatch', 'fractions', 'functools', 'gc', 'getpass', 'glob',
  'gzip', 'hashlib', 'heapq', 'hmac', 'html', 'http', 'imaplib', 'importlib', 'inspect', 'io',
  'ipaddress', 'itertools', 'json', 'logging', 'lzma', 'math', 'mimetypes', 'multiprocessing',
  'numbers', 'operator', 'os', 'pathlib', 'pickle', 'platform', 'pprint', 'queue', 'random',
  're', 'sched', 'secrets', 'select', 'selectors', 'shlex', 'shutil', 'signal', 'smtplib',
  'socket', 'socketserver', 'sqlite3', 'ssl', 'stat', 'statistics', 'string', 'struct',
  'subprocess', 'sys', 'tempfile', 'textwrap', 'threading', 'time', 'timeit', 'tkinter',
  'traceback', 'types', 'typing', 'unicodedata', 'unittest', 'urllib', 'uuid', 'warnings',
  'weakref', 'xml', 'zipfile', 'zlib', 'zoneinfo',
]);

const NODE_BUILTINS: ReadonlySet<string> = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants',
  'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2',
  'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode',
  'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'sys', 'timers', 'tls',
  'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

const NPM_NAME = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const PYPI_NAME = /^[a-z0-9][a-z0-9-]*$/;

function isRelative(spec: string): boolean {
  return spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('~');
}

/** Reduces a JS module specifier to its package name (`lodash/fp` -> `lodash`). */
function jsPackageName(spec: string): string | null {
  if (isRelative(spec)) return null;
  const withoutScheme = spec.startsWith('node:') ? null : spec;
  if (withoutScheme === null) return null;
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? '');
  if (!name || NODE_BUILTINS.has(name)) return null;
  return name;
}

function pythonPackageName(spec: string): string | null {
  if (isRelative(spec)) return null;
  const top = spec.split('.')[0] ?? '';
  if (!top || PYTHON_BUILTINS.has(top)) return null;
  return IMPORT_TABLE[top] ?? top;
}

/** First capture group; 
oUncheckedIndexedAccess makes direct indexing unsafe. */
function g1(m: RegExpMatchArray): string {
  return m[1] ?? '';
}

function stripQuotes(token: string): string {
  return token.replace(/^['"]+|['"]+$/g, '');
}

/** Names listed after `pip install` / `npm install`, without flags, paths or URLs. */
function installTokens(args: string, flagsWithValue: ReadonlySet<string>): string[] {
  const tokens = args.split(/\s+/).map(stripQuotes).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    if (t.startsWith('-')) {
      if (flagsWithValue.has(t)) i++;
      continue;
    }
    if (isRelative(t) || t.includes('://') || t.includes('+') || t.includes('\\')) continue;
    if (!t.startsWith('@') && t.includes('/')) continue;
    out.push(t);
  }
  return out;
}

const PIP_FLAGS_WITH_VALUE: ReadonlySet<string> = new Set([
  '-r', '--requirement', '-e', '--editable', '-c', '--constraint', '-i', '--index-url',
  '--extra-index-url', '-f', '--find-links', '-t', '--target', '--prefix', '--root',
]);
const NPM_FLAGS_WITH_VALUE: ReadonlySet<string> = new Set(['--prefix', '--registry', '--tag']);

function pythonRawNames(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) {
    for (const part of g1(m).split(',')) {
      const mod = part.trim().split(/\s+/)[0] ?? '';
      const name = mod ? pythonPackageName(mod) : null;
      if (name) out.push(name);
    }
  }
  for (const m of text.matchAll(/^[ \t]*from[ \t]+(\S+)[ \t]+import\b/gm)) {
    const name = pythonPackageName(g1(m));
    if (name) out.push(name);
  }
  for (const m of text.matchAll(/\bpip3?[ \t]+install\b([^\n;&|`]*)/g)) {
    out.push(...installTokens(g1(m), PIP_FLAGS_WITH_VALUE));
  }
  return out;
}

function javascriptRawNames(text: string): string[] {
  const out: string[] = [];
  const specs: string[] = [];
  for (const m of text.matchAll(/\bimport\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"\n]+)['"]/g)) specs.push(g1(m));
  for (const m of text.matchAll(/\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)) specs.push(g1(m));
  for (const m of text.matchAll(/\bexport\s+[^'"`;]*?\s+from\s+['"]([^'"\n]+)['"]/g)) specs.push(g1(m));
  for (const spec of specs) {
    const name = jsPackageName(spec);
    if (name) out.push(name);
  }
  for (const m of text.matchAll(/\bnpm[ \t]+(?:install|i|add)\b([^\n;&|`]*)/g)) {
    out.push(...installTokens(g1(m), NPM_FLAGS_WITH_VALUE));
  }
  return out;
}

export function extractNames(responseText: string, language: Language): ExtractedName[] {
  const ecosystem: Ecosystem = language === 'python' ? 'pypi' : 'npm';
  const rawNames = language === 'python' ? pythonRawNames(responseText) : javascriptRawNames(responseText);
  const shape = ecosystem === 'npm' ? NPM_NAME : PYPI_NAME;
  const result: ExtractedName[] = [];
  for (const raw of rawNames) {
    const normalizedName = normalize(ecosystem, raw);
    if (normalizedName === '' || !shape.test(normalizedName)) continue;
    if (ecosystem === 'npm' && NODE_BUILTINS.has(normalizedName)) continue;
    if (ecosystem === 'pypi' && PYTHON_BUILTINS.has(normalizedName)) continue;
    result.push({ ecosystem, raw, normalizedName });
  }
  return result;
}

/** One entry per (ecosystem, normalizedName), sorted so input order does not matter. */
export function dedupe(names: ExtractedName[]): ExtractedName[] {
  const byKey = new Map<string, ExtractedName>();
  for (const n of names) {
    const key = `${n.ecosystem}:${n.normalizedName}`;
    const existing = byKey.get(key);
    // Keep the smallest raw spelling so the choice is order-independent.
    if (!existing || n.raw < existing.raw) byKey.set(key, n);
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}
