// Generators for the parser-shell-redirections property tests.
// They reuse `parser.generators.ts` unchanged and only add redirection words.
// Base segments are joined with single spaces and contain no quotes, so
// `segment.split(' ')` gives back their tokens exactly.

import fc from 'fast-check';
import type { Ecosystem } from '../src/types.js';
import { structuredSegment, type StructuredSegment } from './parser.generators.js';
import { commandWithoutInstall } from './parser.generators.js';

export const lowerWord = (maxExtra: number): fc.Arbitrary<string> =>
  fc
    .tuple(
      fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'),
      fc.stringMatching(new RegExp(`^[a-z0-9]{0,${maxExtra}}$`)),
    )
    .map(([head, tail]) => head + tail);

/** A file descriptor number N or M, as written in the shell. */
const fd: fc.Arbitrary<string> = fc.nat(99).map(String);

/** Operators that take the next word as their target when written alone. */
export const standaloneOperator: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('>', '>>', '<', '&>', '&>>', '*>', '*>>', '>|', '>&', '*>&', '<&'),
  fd.map((n) => `${n}>`),
  fd.map((n) => `${n}>>`),
  fd.map((n) => `${n}<`),
  fd.map((n) => `${n}>|`),
  fd.map((n) => `${n}>&`),
);

/** Operators that can be glued to a file target in one word. */
const gluableOperator: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('>', '>>', '<', '&>', '&>>', '*>', '*>>', '>|'),
  fd.map((n) => `${n}>`),
  fd.map((n) => `${n}>>`),
  fd.map((n) => `${n}<`),
  fd.map((n) => `${n}>|`),
);

/** A redirection target. Never a registry package word on its own merit. */
export const redirectionTarget: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('out.log', 'err.log', 'all.log', 'in.txt', '/dev/null', '1', '2'),
  lowerWord(6).map((s) => `${s}.log`),
);

/** Complete descriptor duplications: `N>&M`, `>&M`, `*>&M`, `N<&M`, `N<&-`. */
export const descriptorDuplication: fc.Arbitrary<string> = fc.oneof(
  fc.tuple(fd, fd).map(([n, m]) => `${n}>&${m}`),
  fd.map((m) => `>&${m}`),
  fd.map((m) => `*>&${m}`),
  fc.tuple(fd, fd).map(([n, m]) => `${n}<&${m}`),
  fd.map((n) => `${n}<&-`),
);

/** One redirection as a self-contained group of tokens (operator and its target). */
export const redirectionUnit: fc.Arbitrary<string[]> = fc.oneof(
  // Standalone operator followed by its target word.
  fc.tuple(standaloneOperator, redirectionTarget).map(([op, target]) => [op, target]),
  // Operator glued to its target.
  fc.tuple(gluableOperator, redirectionTarget).map(([op, target]) => [`${op}${target}`]),
  // Operator glued to a quoted target that contains a space.
  fc
    .tuple(gluableOperator, fc.constantFrom('"my log.txt"', "'err log.txt'", '"out file.log"'))
    .map(([op, target]) => [`${op}${target}`]),
  // Complete descriptor duplication, no target.
  descriptorDuplication.map((d) => [d]),
);

/** Clobber redirections only: `>| t`, `N>| t`, `>|t`. */
export const clobberUnit: fc.Arbitrary<string[]> = fc.oneof(
  redirectionTarget.map((t) => ['>|', t]),
  fc.tuple(fd, redirectionTarget).map(([n, t]) => [`${n}>|`, t]),
  redirectionTarget.map((t) => [`>|${t}`]),
);

export interface Placement {
  /** Token boundary: 0 is before the first token, `tokens.length` is after the last one. */
  index: number;
  tokens: string[];
}

/** Inserts groups of tokens at token boundaries. Groups at the same boundary keep their order. */
export function insertUnits(tokens: string[], placements: Placement[]): string[] {
  const out: string[] = [];
  for (let i = 0; i <= tokens.length; i++) {
    for (const p of placements) if (p.index === i) out.push(...p.tokens);
    if (i < tokens.length) out.push(tokens[i] as string);
  }
  return out;
}

export interface RedirectedSegment {
  base: StructuredSegment;
  /** The base segment with redirections inserted. Expected `rawCommand`. */
  segment: string;
  /** Every operator and target word that was inserted. */
  redirectionWords: string[];
}

/**
 * A structured install segment with 0 to 3 redirection units inserted at random
 * token boundaries (before the command, inside multi-word commands, between an
 * option and its value, after the last word), plus an optional bare operator
 * with no target as the very last word.
 */
export const redirectedSegment: fc.Arbitrary<RedirectedSegment> = fc
  .tuple(
    structuredSegment,
    fc.array(fc.tuple(redirectionUnit, fc.nat()), { maxLength: 3 }),
    fc.option(standaloneOperator, { nil: undefined }),
  )
  .map(([base, units, trailing]): RedirectedSegment => {
    const tokens = base.segment.split(' ');
    const placements = units.map(([unit, at]) => ({ index: at % (tokens.length + 1), tokens: unit }));
    const withUnits = insertUnits(tokens, placements);
    const finalTokens = trailing === undefined ? withUnits : [...withUnits, trailing];
    const redirectionWords = [...units.flatMap(([unit]) => unit), ...(trailing === undefined ? [] : [trailing])];
    return { base, segment: finalTokens.join(' '), redirectionWords };
  });

export interface ClobberedSegment {
  base: StructuredSegment;
  segment: string;
  /** The inserted clobber text, exactly as it appears in `segment`. */
  unitText: string;
}

function placeOne(
  unit: fc.Arbitrary<string[]>,
): fc.Arbitrary<ClobberedSegment> {
  return fc.tuple(structuredSegment, unit, fc.nat()).map(([base, tokensOfUnit, at]): ClobberedSegment => {
    const tokens = base.segment.split(' ');
    const index = at % (tokens.length + 1);
    const segment = insertUnits(tokens, [{ index, tokens: tokensOfUnit }]).join(' ');
    return { base, segment, unitText: tokensOfUnit.join(' ') };
  });
}

/** Design Property 7, first arm: one clobber unit at a random token boundary. */
export const clobberedSegment: fc.Arbitrary<ClobberedSegment> = placeOne(clobberUnit);

/**
 * Design Property 7, first arm, even backslashes: `\\>| t`. Two backslashes do
 * not escape the `>`, so the `|` belongs to a clobber and must not split.
 */
export const evenBackslashClobberSegment: fc.Arbitrary<ClobberedSegment> = placeOne(
  redirectionTarget.map((t) => ['\\\\>|', t]),
);

export interface DuplicationCase {
  ecosystem: Ecosystem;
  command: string;
  /** Registry package word placed after the duplication. */
  word: string;
}

/**
 * Design Property 2 (bugfix.md 2.8, "prefix d w"): an install segment, then a
 * descriptor duplication `d`, then IMMEDIATELY a package word `w`. An optional
 * second duplication goes at a random token boundary of the segment; it never
 * separates `d` from `w`.
 */
export const duplicationCase: fc.Arbitrary<DuplicationCase> = fc
  .tuple(
    structuredSegment,
    descriptorDuplication,
    lowerWord(8),
    fc.option(fc.tuple(descriptorDuplication, fc.nat()), { nil: undefined }),
  )
  .map(([base, d, word, extra]): DuplicationCase => {
    const tokens = base.segment.split(' ');
    const prefix =
      extra === undefined
        ? tokens
        : insertUnits(tokens, [{ index: extra[1] % (tokens.length + 1), tokens: [extra[0]] }]);
    const command = [...prefix, d, word].join(' ');
    return { ecosystem: base.ecosystem, command, word };
  });

export const AMPERSAND_SEPARATORS = [' & ', '&', ' &', '& '] as const;

const NPM_COMMANDS = ['npm i', 'npm install', 'npm add', 'pnpm add', 'pnpm i', 'pnpm install', 'yarn add', 'bun add'] as const;

export interface GluedClobberCase {
  command: string;
  expectedNames: string[];
}

/**
 * Design Property 7, fourth arm: `p>|t` and `p>| t` glued to a package word,
 * followed by more package words. Nothing may be hidden.
 */
export const gluedClobberCase: fc.Arbitrary<GluedClobberCase> = fc
  .tuple(
    fc.constantFrom(...NPM_COMMANDS),
    lowerWord(8),
    lowerWord(6),
    fc.array(lowerWord(8), { maxLength: 2 }),
    fc.boolean(),
  )
  .map(([cmd, p, t, extras, spaced]): GluedClobberCase => {
    const tail = extras.length === 0 ? '' : ` ${extras.join(' ')}`;
    return spaced
      ? { command: `${cmd} ${p}>| ${t}${tail}`, expectedNames: [`${p}>|`, t, ...extras] }
      : { command: `${cmd} ${p}>|${t}${tail}`, expectedNames: [`${p}>|${t}`, ...extras] };
  });

// ---------------------------------------------------------------------------
// Task 2: preservation generators. Added after the task 1 generators, which
// are left unchanged.
// ---------------------------------------------------------------------------

/**
 * Words that look like redirections or separators but are not, plus a few
 * that are (`\>&`). Inputs that fall in the bug condition are filtered out by
 * the test with its own `isBugCondition`.
 */
export const preservationWord: fc.Arbitrary<string> = fc.constantFrom(
  '"a&b"',
  "'x>y'",
  '">out"',
  '">"=1',
  '"&"',
  "'a && b'",
  '"2>&1"',
  '\\&',
  '\\\\\\&',
  '\\>out',
  '\\>',
  '\\>&',
);

/** An install segment with 0 to 2 preservation words inserted, or a command without install. */
const preservationSegment: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(structuredSegment, fc.array(fc.tuple(preservationWord, fc.nat()), { maxLength: 2 }))
    .map(([base, words]) => {
      const tokens = base.segment.split(' ');
      const placements = words.map(([word, at]) => ({ index: at % (tokens.length + 1), tokens: [word] }));
      return insertUnits(tokens, placements).join(' ');
    }),
  commandWithoutInstall,
);

/**
 * Joiners: the existing separators, and fragments whose `|` stays a pipe:
 * after a quoted `>`, after an escaped `>`, and in `>>|`, `>&|`, `<>|`
 * (glued to a word, or standalone).
 */
export const PRESERVATION_JOINERS = [
  ' && ',
  ' || ',
  ' ; ',
  ' | ',
  ' ">"| ',
  ' \\>| ',
  ' \\\\\\>| ',
  ' x>>| ',
  ' x>&| ',
  ' x<>| ',
  ' >>| ',
  ' >&| ',
  ' <>| ',
] as const;

/** Design Property 4: one to three segments joined with preservation joiners. */
export const preservationCommand: fc.Arbitrary<string> = fc
  .array(preservationSegment, { minLength: 1, maxLength: 3 })
  .chain((segments) =>
    fc
      .array(fc.constantFrom(...PRESERVATION_JOINERS), {
        minLength: segments.length - 1,
        maxLength: segments.length - 1,
      })
      .map((joiners) => segments.reduce((acc, seg, i) => acc + (joiners[i - 1] ?? '') + seg)),
  );

/**
 * Design Property 2, guard arm: install segment words, then a descriptor
 * duplication `d`, then immediately a package word `w`. No other duplication.
 */
export const duplicationGuardCase: fc.Arbitrary<DuplicationCase> = fc
  .tuple(structuredSegment, descriptorDuplication, lowerWord(8))
  .map(([base, d, word]): DuplicationCase => ({
    ecosystem: base.ecosystem,
    command: `${base.segment} ${d} ${word}`,
    word,
  }));

/** Design Property 7, second and third arms: the `|` after these stays a pipe. */
export const PIPE_KEEPING_PREFIXES = {
  escaped: ['echo \\>', 'echo \\\\\\>'],
  nonClobber: ['echo >>', 'echo >&', 'echo <>'],
} as const;
