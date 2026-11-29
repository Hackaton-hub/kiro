// Static text analysis of shell install commands. No I/O, no execution.

import { normalize } from "./normalize.js";
import type { Ecosystem, PackageRef, Source } from "./types.js";

type QuoteChar = "'" | '"';

function isQuote(ch: string): ch is QuoteChar {
  return ch === "'" || ch === '"';
}

/**
 * Splits a command on `&&`, `||`, `;` and `|` found outside quotes.
 * Segments keep their quotes so `rawCommand` can hold the untouched text;
 * surrounding whitespace is trimmed and empty segments are dropped.
 * An unterminated quote swallows the rest of the command.
 */
export function splitSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: QuoteChar | null = null;

  const flush = (): void => {
    const trimmed = current.trim();
    if (trimmed !== "") segments.push(trimmed);
    current = "";
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command.charAt(i);

    if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (isQuote(ch)) {
      quote = ch;
      current += ch;
      continue;
    }

    const next = command.charAt(i + 1);
    // Two-character delimiters must be matched before the single `|`.
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      flush();
      i += 1;
    } else if (ch === ";" || ch === "|") {
      flush();
    } else {
      current += ch;
    }
  }
  flush();
  return segments;
}

/**
 * Splits a segment on whitespace outside quotes, then strips one layer of
 * matching surrounding quotes from each token.
 */
export function tokenize(segment: string): string[] {
  const raw: string[] = [];
  let current = "";
  let quote: QuoteChar | null = null;

  const flush = (): void => {
    if (current !== "") raw.push(current);
    current = "";
  };

  for (const ch of segment) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (isQuote(ch)) {
      quote = ch;
      current += ch;
    } else if (/\s/.test(ch)) {
      flush();
    } else {
      current += ch;
    }
  }
  flush();

  return raw.map(stripOuterQuotes);
}

function stripOuterQuotes(token: string): string {
  if (token.length >= 2) {
    const first = token.charAt(0);
    if (isQuote(first) && token.charAt(token.length - 1) === first) {
      return token.slice(1, -1);
    }
  }
  return token;
}

const ASSIGNMENT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isAssignment(token: string): boolean {
  if (token.startsWith("-")) return false;
  const eq = token.indexOf("=");
  return eq > 0 && ASSIGNMENT_NAME.test(token.slice(0, eq));
}

/**
 * Drops an optional single `sudo`, then any leading `NAME=value` tokens.
 * Only used for matching; callers keep the original segment as `rawCommand`.
 */
export function skipSegmentPrefix(tokens: string[]): string[] {
  let i = 0;
  if (tokens[i] === "sudo") i += 1;
  while (i < tokens.length && isAssignment(tokens[i] as string)) i += 1;
  return tokens.slice(i);
}

interface InstallEntry {
  ecosystem: Ecosystem;
  words: string[];
}

// Ordered longest first so `uv pip install` is never read as a shorter entry.
const INSTALL_TABLE: InstallEntry[] = (
  [
    ["python3 -m pip install", "pypi"],
    ["python -m pip install", "pypi"],
    ["py -m pip install", "pypi"],
    ["uv pip install", "pypi"],
    ["pip3 install", "pypi"],
    ["pip install", "pypi"],
    ["poetry add", "pypi"],
    ["uv add", "pypi"],
    ["npm install", "npm"],
    ["pnpm install", "npm"],
    ["npm add", "npm"],
    ["pnpm add", "npm"],
    ["yarn add", "npm"],
    ["bun add", "npm"],
    ["npm i", "npm"],
    ["pnpm i", "npm"],
  ] as const
)
  .map(([text, ecosystem]): InstallEntry => ({ ecosystem, words: text.split(" ") }))
  .sort((a, b) => b.words.length - a.words.length);

/**
 * Matches the leading tokens (prefix already skipped) against the fixed
 * install-command table. Returns the ecosystem and the remaining tokens,
 * or null when the segment is not an install command.
 */
export function matchInstallCommand(
  tokens: string[],
): { ecosystem: Ecosystem; rest: string[] } | null {
  for (const entry of INSTALL_TABLE) {
    if (entry.words.every((word, i) => tokens[i] === word)) {
      return { ecosystem: entry.ecosystem, rest: tokens.slice(entry.words.length) };
    }
  }
  return null;
}

// Private to this module: it must not compete with the shared contract types.
type Classification =
  | { kind: "skip" }
  | { kind: "skip-with-next" }
  | { kind: "non-registry" }
  | { kind: "package" };

// Options whose value is the next token. The fused `--name=value` form is
// not listed: it carries its value in one token and is a plain skip.
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "--registry",
  "--index-url",
  "--extra-index-url",
  "-i",
  "-r",
  "-c",
  "-e",
  "--editable",
  "--target",
]);

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const ARCHIVE_EXTENSION = /\.(tgz|tar\.gz|tar\.bz2|tar\.xz|tar|zip|whl|egg)$/i;

function isNonRegistrySpec(token: string): boolean {
  return (
    token.startsWith(".") ||
    token.startsWith("/") ||
    token.startsWith("~") ||
    URL_SCHEME.test(token) ||
    token.startsWith("git+") ||
    token.startsWith("github:") ||
    // `user/repo` is GitHub shorthand; scoped names like `@types/node` are registry packages.
    (token.includes("/") && !token.startsWith("@")) ||
    ARCHIVE_EXTENSION.test(token)
  );
}

/**
 * Classifies one token of an install command. `nextToken` is accepted for
 * the caller's walk; consuming it is the caller's job on `skip-with-next`.
 */
export function classifyToken(
  token: string,
  _nextToken: string | undefined,
): Classification {
  if (VALUE_OPTIONS.has(token)) return { kind: "skip-with-next" };
  if (token.startsWith("-")) return { kind: "skip" };
  if (isNonRegistrySpec(token)) return { kind: "non-registry" };
  return { kind: "package" };
}

const PYPI_SEPARATORS = ["[", "==", ">=", "<=", "~=", "!=", "<", ">"] as const;

function emptyToUndefined(value: string): string | undefined {
  return value === "" ? undefined : value;
}

function splitNpm(token: string): { name: string; version?: string } {
  // A scoped name starts with `@`, so its version `@` comes after the first `/`.
  const from = token.startsWith("@") ? Math.max(token.indexOf("/"), 0) : 0;
  const at = token.indexOf("@", from);
  if (at <= 0) return { name: token };
  const version = emptyToUndefined(token.slice(at + 1));
  return version === undefined ? { name: token.slice(0, at) } : { name: token.slice(0, at), version };
}

function splitPypi(token: string): { name: string; version?: string } {
  let start = -1;
  for (const separator of PYPI_SEPARATORS) {
    const index = token.indexOf(separator);
    if (index !== -1 && (start === -1 || index < start)) start = index;
  }
  if (start === -1) return { name: token };

  const name = token.slice(0, start);
  let rest = token.slice(start);
  if (rest.startsWith("[")) {
    // Extras are not a version: skip the `[...]` block, keep what follows.
    const close = rest.indexOf("]");
    rest = close === -1 ? "" : rest.slice(close + 1);
  }
  const version = emptyToUndefined(rest);
  return version === undefined ? { name } : { name, version };
}

/** Splits a package token into its name and optional version or range. */
export function splitNameAndVersion(
  token: string,
  ecosystem: Ecosystem,
): { name: string; version?: string } {
  return ecosystem === "npm" ? splitNpm(token) : splitPypi(token);
}

/** Builds one PackageRef; `normalizedName` always comes from the shared `normalize`. */
export function buildRef(
  name: string,
  version: string | undefined,
  ecosystem: Ecosystem,
  source: Source,
  rawCommand: string,
): PackageRef {
  const ref: PackageRef = {
    ecosystem,
    name,
    normalizedName: normalize(ecosystem, name),
    source,
    rawCommand,
  };
  if (version !== undefined) ref.version = version;
  return ref;
}

function parseSegment(segment: string, source: Source): PackageRef[] {
  const match = matchInstallCommand(skipSegmentPrefix(tokenize(segment)));
  if (match === null) return [];

  const refs: PackageRef[] = [];
  const { ecosystem, rest } = match;
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i] as string;
    const { kind } = classifyToken(token, rest[i + 1]);
    if (kind === "skip-with-next") {
      i += 1;
    } else if (kind === "package") {
      const { name, version } = splitNameAndVersion(token, ecosystem);
      // An empty name (e.g. a token like `@1`) is not a package.
      if (name !== "") refs.push(buildRef(name, version, ecosystem, source, segment));
    }
  }
  return refs;
}

/**
 * Finds the registry packages a shell command would install.
 * Static text analysis only: total, deterministic, never throws, and the
 * command is never logged because it may carry secrets.
 */
export function parseInstallCommand(command: unknown, source: Source): PackageRef[] {
  if (typeof command !== "string" || command.trim() === "") return [];
  try {
    return splitSegments(command).flatMap((segment) => parseSegment(segment, source));
  } catch {
    return [];
  }
}
