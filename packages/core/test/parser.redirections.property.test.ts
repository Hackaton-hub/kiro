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
