// Static text analysis of shell install commands. No I/O, no execution.

import { normalize } from "./normalize.js";
import type { Ecosystem, PackageRef, Source } from "./types.js";

type QuoteChar = "'" | '"';

function isQuote(ch: string): ch is QuoteChar {
  return ch === "'" || ch === '"';
}

/** True when an odd number of backslashes directly precedes `command[i]`. */
function isEscaped(command: string, i: number): boolean {
  let count = 0;
  for (let j = i - 1; j >= 0 && command.charAt(j) === "\\"; j--) count += 1;
  return count % 2 === 1;
}

/**
 * A lone `&` that belongs to a redirection (`2>&1`, `>&2`, `0<&-`, `&>`, `&>>`)
 * is not a command separator. The previous character is read from `command`
 * because `current` may just have been flushed. Outside quotes, a previous
 * `>` or `<` is always unquoted: a closing quote would be the previous character.
 */
function isRedirectionAmpersand(command: string, i: number): boolean {
  if (isEscaped(command, i)) return false;
  const prev = command.charAt(i - 1);
  if ((prev === ">" || prev === "<") && !isEscaped(command, i - 1)) return true;
  return command.charAt(i + 1) === ">";
}

/**
 * The `|` of `>|` and `N>|` is part of the redirection, not a pipe. Treating it
 * as a pipe would move the target and every later word into another segment,
 * hiding a real package. `>>|`, `>&|` and `<>|` are not clobber forms and keep
 * the old pipe meaning, so an install after them is still analyzed.
 */
function isClobberPipe(command: string, i: number): boolean {
  if (command.charAt(i - 1) !== ">" || isEscaped(command, i - 1)) return false;
  const before = command.charAt(i - 2);
  return before !== ">" && before !== "&" && before !== "<";
}

/**
 * Splits a command on `&&`, `||`, `;`, `|`, a lone `&` and a line break
 * (`\n`, `\r\n`, `\r`) found outside quotes.
 * Segments keep their quotes so `rawCommand` can hold the untouched text;
 * surrounding whitespace is trimmed and empty segments are dropped.
 * An unterminated quote swallows the rest of the command.
 *
 * A line continuation (unescaped `\` or PowerShell backtick before a line
 * break) is read two ways, because we do not know which shell runs the
 * command: joined, as bash or PowerShell would, and also as a new command
 * starting on the next line, as cmd or PowerShell would for a `\`. Both
 * readings are returned so neither can hide an install.
 *
 * A `#` comment is also read two ways: in bash and PowerShell its quotes open
 * nothing, in cmd `#` is ordinary text. Segments found only by the
 * comment-aware reading are appended, so no segment of either reading is lost.
 */
export function splitSegments(command: string): string[] {
  const plain = splitReading(command, false);
  const aware = splitReading(command, true);
  return [...plain, ...aware.filter((segment) => !plain.includes(segment))];
}

// `#` opens a comment only at the start of a word, so `pkg#tag` and URLs do not.
function startsComment(command: string, i: number): boolean {
  return command.charAt(i) === "#" && (i === 0 || /[\s;&|(]/.test(command.charAt(i - 1)));
}

function splitReading(command: string, commentAware: boolean): string[] {
  const segments: string[] = [];
  let current = "";
  // Offsets in `current` where a line that follows a continuation starts.
  let lineStarts: number[] = [];
  let quote: QuoteChar | null = null;
  let inComment = false;

  const flush = (): void => {
    const readings = [current, ...lineStarts.map((start) => current.slice(start))];
    const pushed = new Set<string>();
    for (const reading of readings) {
      const trimmed = reading.trim();
      if (trimmed !== "" && !pushed.has(trimmed)) {
        pushed.add(trimmed);
        segments.push(trimmed);
      }
    }
    current = "";
    lineStarts = [];
  };
  const lineBreakLength = (at: number): number => {
    const c = command.charAt(at);
    if (c === "\r") return command.charAt(at + 1) === "\n" ? 2 : 1;
    return c === "\n" ? 1 : 0;
  };
  // An even run of `\` or backticks ending at `at` escapes itself, not the line break.
  const isOddRun = (at: number, mark: string): boolean => {
    let count = 0;
    for (let j = at; j >= 0 && command.charAt(j) === mark; j--) count += 1;
    return count % 2 === 1;
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command.charAt(i);

    if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (commentAware && startsComment(command, i)) inComment = true;
    if (isQuote(ch) && !inComment) {
      quote = ch;
      current += ch;
      continue;
    }

    const breakAfter = lineBreakLength(i + 1);
    // A line break, continued or not, ends the comment.
    if (lineBreakLength(i) > 0 || lineBreakLength(i + 1) > 0) inComment = false;
    if ((ch === "\\" || ch === "`") && breakAfter > 0 && isOddRun(i, ch)) {
      // bash drops `\`+newline; PowerShell reads backtick+newline as a word break.
      if (ch === "`") current += " ";
      lineStarts.push(current.length);
      i += breakAfter;
      continue;
    }
    const breakHere = lineBreakLength(i);
    if (breakHere > 0) {
      flush();
      i += breakHere - 1;
      continue;
    }

    const next = command.charAt(i + 1);
    // Two-character delimiters must be matched before the single `|`.
    if (ch === "&" && next === "&") {
      flush();
      i += 1;
    } else if (ch === "&") {
      // An escaped `&` is literal text: splitting on it would hide the words after it.
      if (isEscaped(command, i) || isRedirectionAmpersand(command, i)) current += ch;
      else flush();
    } else if (ch === "|" && isClobberPipe(command, i)) {
      // Checked before `||` so `>||` reads as `>|` then a pipe, like the shell lexer.
      current += ch;
    } else if (ch === "|" && next === "|") {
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
 * Splits a segment on whitespace outside quotes and keeps the quotes, so a
 * later step can tell an unquoted `>out` from a quoted `">out"`.
 */
export function tokenizeRaw(segment: string): string[] {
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
  return raw;
}

/**
 * Splits a segment on whitespace outside quotes, then strips one layer of
 * matching surrounding quotes from each token.
 */
export function tokenize(segment: string): string[] {
  return tokenizeRaw(segment).map(stripOuterQuotes);
}

// Closed, anchored list of redirection operators, longest forms first so
// `2>&` and `2>|` win over `2>`. A raw token starting with a quote never matches.
const REDIRECTION_OPERATOR = /^(?:\d*[<>]&|\*>&|&>>?|\*>>?|\d*>\||\d*(?:>>?|<))/;

/**
 * Removes redirection words from raw tokens. Only a word that is exactly an
 * operator also drops the next word (its target): dropping one word too many
 * would let a real package through unchecked. Glued forms and descriptor
 * duplications (`2>&1`, `3<&0`) carry their target and drop only themselves.
 */
export function stripRedirections(tokens: string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as string;
    const match = REDIRECTION_OPERATOR.exec(token);
    if (match === null) kept.push(token);
    else if (match[0].length === token.length) i += 1;
  }
  return kept;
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
  // Redirections go before prefix and table matching, so `2>&1 npm i x` and
  // `npm 2>&1 install x` cannot hide the install from the gate.
  const tokens = stripRedirections(tokenizeRaw(segment)).map(stripOuterQuotes);
  const match = matchInstallCommand(skipSegmentPrefix(tokens));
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
