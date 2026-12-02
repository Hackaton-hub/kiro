// Frozen copy of the parser pipeline as it was before the
// parser-shell-redirections fix. It is the oracle for the preservation
// property (Design Property 4). Only the pieces the fix changes are copied
// here; the unchanged exports are reused. Never edit this file.

import {
  buildRef,
  classifyToken,
  matchInstallCommand,
  skipSegmentPrefix,
  splitNameAndVersion,
} from '../src/parser.js';
import type { PackageRef, Source } from '../src/types.js';

type QuoteChar = "'" | '"';

function isQuote(ch: string): ch is QuoteChar {
  return ch === "'" || ch === '"';
}

export function legacySplitSegments(command: string): string[] {
  const segments: string[] = [];
  let current = '';
  let quote: QuoteChar | null = null;

  const flush = (): void => {
    const trimmed = current.trim();
    if (trimmed !== '') segments.push(trimmed);
    current = '';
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
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flush();
      i += 1;
    } else if (ch === ';' || ch === '|') {
      flush();
    } else {
      current += ch;
    }
  }
  flush();
  return segments;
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

export function legacyTokenize(segment: string): string[] {
  const raw: string[] = [];
  let current = '';
  let quote: QuoteChar | null = null;

  const flush = (): void => {
    if (current !== '') raw.push(current);
    current = '';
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

function legacyParseSegment(segment: string, source: Source): PackageRef[] {
  const match = matchInstallCommand(skipSegmentPrefix(legacyTokenize(segment)));
  if (match === null) return [];

  const refs: PackageRef[] = [];
  const { ecosystem, rest } = match;
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i] as string;
    const { kind } = classifyToken(token, rest[i + 1]);
    if (kind === 'skip-with-next') {
      i += 1;
    } else if (kind === 'package') {
      const { name, version } = splitNameAndVersion(token, ecosystem);
      if (name !== '') refs.push(buildRef(name, version, ecosystem, source, segment));
    }
  }
  return refs;
}

export function legacyParseInstallCommand(command: unknown, source: Source): PackageRef[] {
  if (typeof command !== 'string' || command.trim() === '') return [];
  try {
    return legacySplitSegments(command).flatMap((segment) => legacyParseSegment(segment, source));
  } catch {
    return [];
  }
}
