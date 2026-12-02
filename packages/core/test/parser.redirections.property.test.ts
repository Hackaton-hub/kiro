import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseInstallCommand, splitSegments } from '../src/parser.js';
import type { PackageRef } from '../src/types.js';
import { commandWithoutInstall, structuredSegment } from './parser.generators.js';
import {
  AMPERSAND_SEPARATORS,
  clobberedSegment,
  duplicationCase,
  evenBackslashClobberSegment,
  gluedClobberCase,
  redirectedSegment,
  type ClobberedSegment,
} from './parser.redirections.generators.js';
import {
  duplicationGuardCase,
  PIPE_KEEPING_PREFIXES,
  preservationCommand,
} from './parser.redirections.generators.js';
import { legacyParseInstallCommand, legacySplitSegments } from './parser.legacy.js';

const NUM_RUNS = 100;

const triple = (ref: PackageRef): { ecosystem: string; name: string; version?: string } => ({
  ecosystem: ref.ecosystem,
  name: ref.name,
  version: ref.version,
});

function expectedTriples(base: { ecosystem: string; packages: { name: string; version?: string }[] }): {
  ecosystem: string;
  name: string;
  version?: string;
}[] {
  return base.packages.map((p) => ({ ecosystem: base.ecosystem, name: p.name, version: p.version }));
}

function checkClobber(generated: ClobberedSegment): void {
  const before = splitSegments(generated.base.segment);
  const after = splitSegments(generated.segment);
  expect(after).toHaveLength(before.length);
  expect(after.some((segment) => segment.includes(generated.unitText))).toBe(true);
}

describe('parser redirections: bug condition properties (task 1)', () => {
  it('Design Property 1: redirections are ignored, packages are kept', () => {
    // Feature: parser-shell-redirections, Property 1: Bug Condition
    // **Validates: Requirements 1.9, 2.1, 2.2, 2.3, 2.4, 2.6, 2.7**
    fc.assert(
      fc.property(redirectedSegment, (generated) => {
        const refs = parseInstallCommand(generated.segment, 'hook');
        expect(refs.map(triple)).toEqual(expectedTriples(generated.base));
        const forbidden = new Set(generated.redirectionWords);
        expect(refs.filter((ref) => forbidden.has(ref.name))).toEqual([]);
        for (const ref of refs) expect(ref.rawCommand).toBe(generated.segment);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 2: a descriptor duplication never swallows the next word', () => {
    // Feature: parser-shell-redirections, Property 2: Bug Condition
    // **Validates: Requirements 2.3, 2.8**
    fc.assert(
      fc.property(duplicationCase, (generated) => {
        const refs = parseInstallCommand(generated.command, 'hook');
        const found = refs.some((ref) => ref.name === generated.word && ref.ecosystem === generated.ecosystem);
        expect(found).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 3: an unquoted, unescaped & separates two commands (main arm)', () => {
    // Feature: parser-shell-redirections, Property 3: Bug Condition
    // **Validates: Requirements 2.5, 3.8**
    const side = fc.oneof(structuredSegment.map((s) => s.segment), commandWithoutInstall);
    fc.assert(
      fc.property(side, side, fc.constantFrom(...AMPERSAND_SEPARATORS), (a, b, sep) => {
        // `>&`, `<&` and `&>` are redirections; an odd backslash run escapes the `&`.
        fc.pre(!/[<>\\]$/.test(a) && !b.startsWith('>'));
        const joined = parseInstallCommand(a + sep + b, 'hook');
        const separate = [...parseInstallCommand(a, 'hook'), ...parseInstallCommand(b, 'hook')];
        expect(joined).toEqual(separate);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 7: >| never acts as a pipe separator (first arm)', () => {
    // Feature: parser-shell-redirections, Property 7: Bug Condition
    // **Validates: Requirements 1.9, 2.2, 2.5, 3.4, 3.8**
    fc.assert(
      fc.property(clobberedSegment, (generated) => {
        checkClobber(generated);
        const refs = parseInstallCommand(generated.segment, 'hook');
        expect(refs.map(triple)).toEqual(expectedTriples(generated.base));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 7: a > after an even run of backslashes is a clobber (first arm)', () => {
    // Feature: parser-shell-redirections, Property 7: Bug Condition
    // **Validates: Requirements 1.9, 2.5, 3.8**
    fc.assert(
      fc.property(evenBackslashClobberSegment, (generated) => {
        checkClobber(generated);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 7: a >| glued to a package word hides nothing (fourth arm)', () => {
    // Feature: parser-shell-redirections, Property 7: Bug Condition
    // **Validates: Requirements 1.9, 2.5**
    fc.assert(
      fc.property(gluedClobberCase, (generated) => {
        expect(splitSegments(generated.command)).toEqual([generated.command]);
        const refs = parseInstallCommand(generated.command, 'hook');
        expect(refs.map((ref) => ref.name)).toEqual(generated.expectedNames);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------
// Task 2: preservation properties. They pass on the unfixed parser and must
// still pass after the fix.
// ---------------------------------------------------------------------------

// Independent copy of the design's operator list. Not imported from the parser.
const REDIRECTION_OPERATOR_COPY = /^(?:\d*[<>]&|\*>&|&>>?|\*>>?|\d*>\||\d*(?:>>?|<))/;

/** Odd number of backslashes directly before `s[i]`. */
function escapedAt(s: string, i: number): boolean {
  let count = 0;
  for (let j = i - 1; j >= 0 && s.charAt(j) === '\\'; j--) count += 1;
  return count % 2 === 1;
}

/** Whitespace split outside quotes, quotes kept (same quote model as the parser). */
function rawWords(segment: string): string[] {
  const words: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const ch of segment) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (/\s/.test(ch)) {
      if (current !== '') words.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current !== '') words.push(current);
  return words;
}

/**
 * The bug condition of design.md, written independently of the parser.
 * Quote model: a quote opens and closes on the same character, a backslash
 * never escapes a quote. `&&` and `||` pair greedily from left to right.
 */
function isBugCondition(x: string): boolean {
  const segments: string[] = [];
  let current = '';
  let quote: string | null = null;
  const cut = (): void => {
    segments.push(current);
    current = '';
  };

  for (let i = 0; i < x.length; i++) {
    const ch = x.charAt(i);
    if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    const prev = x.charAt(i - 1);
    const next = x.charAt(i + 1);
    if (ch === '&') {
      if (next === '&') {
        cut();
        i += 1;
        continue;
      }
      if (escapedAt(x, i)) {
        current += ch;
        continue;
      }
      const redirection = ((prev === '<' || prev === '>') && !escapedAt(x, i - 1)) || next === '>';
      if (!redirection) return true; // lone, unescaped `&`
      current += ch;
      continue;
    }
    if (ch === '|') {
      const before = x.charAt(i - 2);
      if (prev === '>' && !escapedAt(x, i - 1) && before !== '>' && before !== '&' && before !== '<') {
        return true; // clobber `>|`
      }
      cut();
      if (next === '|') i += 1;
      continue;
    }
    if (ch === ';') {
      cut();
      continue;
    }
    current += ch;
  }
  cut();

  return segments.some((segment) => rawWords(segment).some((word) => REDIRECTION_OPERATOR_COPY.test(word)));
}

const TOTALITY_ALPHABET = ['>', '<', '&', '*', '2', '1', '-', ' ', '"', "'", ';', '|', 'a', 'npm i '] as const;

describe('parser redirections: preservation properties (task 2)', () => {
  it('Design Property 4: outside the bug condition the result equals the legacy parser', () => {
    // Feature: parser-shell-redirections, Property 4: Preservation
    // **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8**
    fc.assert(
      fc.property(preservationCommand, (command) => {
        fc.pre(!isBugCondition(command));
        expect(parseInstallCommand(command, 'hook')).toEqual(legacyParseInstallCommand(command, 'hook'));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 5: the parser is total on operator-rich strings and non-strings', () => {
    // Feature: parser-shell-redirections, Property 5: Totality
    // **Validates: Requirements 2.7, 3.6**
    const input = fc.oneof(fc.stringOf(fc.constantFrom(...TOTALITY_ALPHABET)), fc.anything());
    fc.assert(
      fc.property(input, (value) => {
        let result: unknown;
        expect(() => {
          result = parseInstallCommand(value, 'hook');
        }).not.toThrow();
        expect(Array.isArray(result)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 3: an escaped & never separates (second arm)', () => {
    // Feature: parser-shell-redirections, Property 3: Preservation arm
    // **Validates: Requirements 2.5, 3.8**
    const side = fc.oneof(structuredSegment.map((s) => s.segment), commandWithoutInstall);
    fc.assert(
      fc.property(side, side, (a, b) => {
        const command = `${a} \\& ${b}`;
        const segments = splitSegments(command);
        expect(segments).toHaveLength(splitSegments(a).length + splitSegments(b).length - 1);
        expect(segments).toEqual(legacySplitSegments(command));
        expect(parseInstallCommand(command, 'hook')).toEqual(legacyParseInstallCommand(command, 'hook'));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 7: a | after an escaped > is still a pipe (second arm)', () => {
    // Feature: parser-shell-redirections, Property 7: Preservation arm
    // **Validates: Requirements 3.4, 3.8**
    fc.assert(
      fc.property(fc.constantFrom(...PIPE_KEEPING_PREFIXES.escaped), structuredSegment, (left, base) => {
        const command = `${left}| ${base.segment}`;
        expect(splitSegments(command)).toEqual([left, base.segment]);
        const refs = parseInstallCommand(command, 'hook');
        expect(refs.map(triple)).toEqual(expectedTriples(base));
        for (const ref of refs) expect(ref.rawCommand).toBe(base.segment);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 7: the | of >>|, >&| and <>| is still a pipe (third arm)', () => {
    // Feature: parser-shell-redirections, Property 7: Preservation arm
    // **Validates: Requirements 2.5, 3.4, 3.8**
    fc.assert(
      fc.property(fc.constantFrom(...PIPE_KEEPING_PREFIXES.nonClobber), structuredSegment, (left, base) => {
        const command = `${left}| ${base.segment}`;
        expect(splitSegments(command)).toEqual([left, base.segment]);
        const refs = parseInstallCommand(command, 'hook');
        expect(refs.map(triple)).toEqual(expectedTriples(base));
        for (const ref of refs) expect(ref.rawCommand).toBe(base.segment);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Design Property 2 guard: the word right after a duplication is always returned', () => {
    // Feature: parser-shell-redirections, Property 2: non-regression guard for 2.8
    // **Validates: Requirements 2.8**
    fc.assert(
      fc.property(duplicationGuardCase, (generated) => {
        const refs = parseInstallCommand(generated.command, 'hook');
        const found = refs.some((ref) => ref.name === generated.word && ref.ecosystem === generated.ecosystem);
        expect(found).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
