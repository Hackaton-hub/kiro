import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalize } from '../src/normalize.js';
import { parseInstallCommand } from '../src/parser.js';
import type { Source } from '../src/types.js';
import { commandWithoutInstall, structuredSegment } from './parser.generators.js';

const NUM_RUNS = 100;

// Deliberately bypasses the types to exercise run-time guards.
function callUnsafe(command: unknown, source: unknown): unknown {
  return parseInstallCommand(command, source as Source);
}

describe('parseInstallCommand: properties', () => {
  it('returns an array and never throws, for any command and any source', () => {
    // Feature: s1-parser, Property 1: Total and non-throwing
    // **Validates: Requirements 5.3, 5.5, 7.1**
    const commandArb = fc.oneof(
      fc.anything(),
      fc.string(),
      fc.fullUnicodeString(),
      structuredSegment.map((s) => s.segment),
      commandWithoutInstall,
    );
    fc.assert(
      fc.property(commandArb, fc.anything(), (command, source) => {
        const result = callUnsafe(command, source);
        return Array.isArray(result);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns only names that are substrings of the command', () => {
    // Feature: s1-parser, Property 2: Returned names come from the command
    // **Validates: Requirements 3.1, 7.2**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    const installPrefix = fc.constantFrom('npm install', 'pnpm add', 'pip install', 'uv pip install');
    const commandArb = fc.oneof(
      structuredSegment.map((s) => s.segment),
      fc.string(),
      fc.tuple(installPrefix, fc.string()).map(([prefix, rest]) => `${prefix} ${rest}`),
    );
    fc.assert(
      fc.property(commandArb, sourceArb, (command, source) =>
        parseInstallCommand(command, source).every((ref) => command.includes(ref.name)),
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns no reference when no segment is an install command', () => {
    // Feature: s1-parser, Property 3: No install keyword means no results
    // **Validates: Requirements 2.4, 7.3**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    fc.assert(
      fc.property(commandWithoutInstall, sourceArb, (command, source) =>
        parseInstallCommand(command, source).length === 0,
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('parseInstallCommand: normalization', () => {
  it('sets normalizedName to normalize(ecosystem, name) for every reference', () => {
    // Feature: s1-parser, Property 4: normalizedName equals normalize(ecosystem, name)
    // **Validates: Requirements 3.3, 6.2, 7.4**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    const commandArb = fc.oneof(
      structuredSegment.map((s) => s.segment),
      fc.string(),
      commandWithoutInstall,
    );
    fc.assert(
      fc.property(commandArb, sourceArb, (command, source) =>
        parseInstallCommand(command, source).every(
          (ref) => ref.normalizedName === normalize(ref.ecosystem, ref.name),
        ),
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('parseInstallCommand: result count and order', () => {
  it('returns one reference per registry package token, in command order', () => {
    // Feature: s1-parser, Property 5: Result count matches registry-package occurrences
    // **Validates: Requirements 2.1, 3.5, 4.1, 4.2, 4.3**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    fc.assert(
      fc.property(structuredSegment, sourceArb, (generated, source) => {
        const refs = parseInstallCommand(generated.segment, source);
        const actual = refs.map((ref) => ({ name: ref.name, version: ref.version }));
        const expected = generated.packages.map((pkg) => ({ name: pkg.name, version: pkg.version }));
        expect(actual).toEqual(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('parseInstallCommand: non-registry specs', () => {
  it('never returns a reference named after a non-registry spec', () => {
    // Feature: s1-parser, Property 6: Non-registry specs never produce a reference
    // **Validates: Requirements 4.4**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    fc.assert(
      fc.property(structuredSegment, sourceArb, (generated, source) => {
        const specs = new Set(generated.nonRegistrySpecs);
        const refs = parseInstallCommand(generated.segment, source);
        expect(refs.filter((ref) => specs.has(ref.name))).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('parseInstallCommand: ecosystem, source and rawCommand', () => {
  it('sets ecosystem, source and the full segment as rawCommand on every reference', () => {
    // Feature: s1-parser, Property 7: Ecosystem, source and rawCommand are set correctly
    // **Validates: Requirements 2.5, 3.4**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    fc.assert(
      fc.property(structuredSegment, sourceArb, (generated, source) => {
        const refs = parseInstallCommand(generated.segment, source);
        expect(refs).toHaveLength(generated.packages.length);
        for (const ref of refs) {
          expect(ref.ecosystem).toBe(generated.ecosystem);
          expect(ref.source).toBe(source);
          expect(ref.rawCommand).toBe(generated.segment);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('parseInstallCommand: determinism', () => {
  it('returns deep-equal arrays for two calls with the same arguments', () => {
    // Feature: s1-parser, Property 8: Determinism
    // **Validates: Requirements 5.1**
    const sourceArb = fc.constantFrom<Source>('hook', 'manifest', 'mcp', 'cli', 'web');
    const commandArb = fc.oneof(
      structuredSegment.map((s) => s.segment),
      commandWithoutInstall,
      fc.string(),
      fc.anything(),
    );
    fc.assert(
      fc.property(commandArb, sourceArb, (command, source) => {
        const first = parseInstallCommand(command, source);
        const second = parseInstallCommand(command, source);
        expect(second).toEqual(first);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
