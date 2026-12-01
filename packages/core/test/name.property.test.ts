import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createNameProvider } from '../src/providers/name.js';
import { levenshtein } from '../src/providers/name.js';
import type { CheckContext, Ecosystem, PackageRef } from '../src/types.js';

const NOW = new Date('2026-11-30T00:00:00Z');
const NUM_RUNS = 100;

function ctx(offline: boolean): CheckContext {
  return { now: NOW, offline, timeoutMs: 4000 };
}

function ref(name: string, ecosystem: Ecosystem): PackageRef {
  return { ecosystem, name, normalizedName: name, source: 'cli' };
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

// Fictional names from a tiny alphabet, so generated lists often hold
// near-duplicates (distance 1 or 2) of each other.
const arbName = fc
  .array(fc.constantFrom('a', 'b', 'c', 'x', 'y', '-'), { minLength: 1, maxLength: 12 })
  .map((chars) => chars.join(''));

const arbEcosystem = fc.constantFrom<Ecosystem>('npm', 'pypi');

// Property 9 inputs: a non-empty popular list per ecosystem, the ecosystem
// under test, an index into its list and an optional confusion on that name.
const arbPopularCase = fc.record({
  npm: fc.array(arbName, { minLength: 1, maxLength: 8 }),
  pypi: fc.array(arbName, { minLength: 1, maxLength: 8 }),
  ecosystem: arbEcosystem,
  pick: fc.nat(),
  withConfusion: fc.boolean(),
  offline: fc.boolean(),
});

type EditKind = 'insert' | 'delete' | 'substitute';
const ALPHABET = ['a', 'b', 'c', 'x', 'y', '-'];

const arbEdit = fc.record({
  kind: fc.constantFrom<EditKind>('insert', 'delete', 'substitute'),
  pos: fc.nat(),
  char: fc.constantFrom(...ALPHABET),
});

function applyEdit(s: string, e: { kind: EditKind; pos: number; char: string }): string {
  if (e.kind === 'insert') {
    const i = e.pos % (s.length + 1);
    return s.slice(0, i) + e.char + s.slice(i);
  }
  if (s.length === 0) return s;
  const i = e.pos % s.length;
  if (e.kind === 'delete') return s.slice(0, i) + s.slice(i + 1);
  return s.slice(0, i) + e.char + s.slice(i + 1);
}

// Property 10 inputs: a popular list, the name to edit, and one or two edits.
const arbLookalikeCase = fc.record({
  npm: fc.array(arbName, { minLength: 1, maxLength: 8 }),
  pypi: fc.array(arbName, { minLength: 1, maxLength: 8 }),
  ecosystem: arbEcosystem,
  pick: fc.nat(),
  edits: fc.array(arbEdit, { minLength: 1, maxLength: 2 }),
  offline: fc.boolean(),
});

const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
describe('name provider properties', () => {
  // Feature: s3-judge, Property 9: Popular names are never flagged
  // **Validates: Requirements 5.4, 5.10**
  it('Property 9: Popular names are never flagged', async () => {
    await fc.assert(
      fc.asyncProperty(arbPopularCase, async (c) => {
        const list = c.ecosystem === 'npm' ? c.npm : c.pypi;
        const name = list[c.pick % list.length]!;
        // A confusion entry on a popular name must not win over the popular check.
        const confusions: Record<string, string> = c.withConfusion
          ? { [sha256Hex(`${c.ecosystem}:${name}`)]: 'fictional-real-pkg' }
          : {};
        const provider = createNameProvider({
          popular: { npm: c.npm, pypi: c.pypi },
          confusions,
        });
        const signals = await provider.collect(ref(name, c.ecosystem), ctx(c.offline));
        expect(signals).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s3-judge, Property 10: Lookalike signals are well formed
  // **Validates: Requirements 5.2, 5.3, 5.6**
  it('Property 10: Lookalike signals are well formed', async () => {
    await fc.assert(
      fc.asyncProperty(arbLookalikeCase, async (c) => {
        const list = c.ecosystem === 'npm' ? c.npm : c.pypi;
        const base = list[c.pick % list.length]!;
        const name = c.edits.reduce(applyEdit, base);
        // Edits may cancel out or land on another popular name: not a lookalike case.
        fc.pre(name.length > 0 && !list.includes(name));

        const provider = createNameProvider({
          popular: { npm: c.npm, pypi: c.pypi },
          confusions: {},
        });
        const signals = await provider.collect(ref(name, c.ecosystem), ctx(c.offline));

        const closest = Math.min(...list.map((p) => levenshtein(name, p, 2)));
        // Requirement 5.2 length thresholds, with no closer name than the bound.
        if (closest === 1) {
          expect(signals).toHaveLength(name.length >= 4 ? 1 : 0);
        } else if (closest === 2) {
          expect(signals).toHaveLength(name.length >= 8 ? 1 : 0);
        } else {
          expect(signals).toEqual([]);
        }

        for (const s of signals) {
          expect(s.id).toBe('name.lookalike');
          expect(s.organ).toBe('name');
          expect(s.strength).toBe('strong');
          expect(s.summary.trim().length).toBeGreaterThan(0);
          expect(s.evidence.length).toBeGreaterThanOrEqual(1);
          for (const e of s.evidence) {
            expect(e.observedAt).toMatch(ISO_8601);
            expect(Number.isNaN(Date.parse(e.observedAt))).toBe(false);
          }
          const alt = s.evidence.find((e) => e.label === 'suggested alternative');
          expect(alt).toBeDefined();
          expect(list).toContain(alt!.value);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s3-judge, Property 11: Malformed data gives an empty list
  // **Validates: Requirements 5.5**
  it('Property 11: Malformed data gives an empty list', async () => {
    const isStringArray = (v: unknown): boolean =>
      Array.isArray(v) && v.every((x) => typeof x === 'string');
    // Mirrors the NameData shape of the design: popular.npm and popular.pypi are
    // string arrays, confusions is a plain object whose values are all strings.
    const hasValidShape = (v: unknown): boolean => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
      const { popular, confusions } = v as Record<string, unknown>;
      if (typeof popular !== 'object' || popular === null || Array.isArray(popular)) return false;
      const p = popular as Record<string, unknown>;
      if (!isStringArray(p.npm) || !isStringArray(p.pypi)) return false;
      if (typeof confusions !== 'object' || confusions === null || Array.isArray(confusions)) {
        return false;
      }
      return Object.values(confusions).every((x) => typeof x === 'string');
    };

    const arbValidData = fc.record({
      popular: fc.record({
        npm: fc.array(arbName, { maxLength: 5 }),
        pypi: fc.array(arbName, { maxLength: 5 }),
      }),
      confusions: fc.dictionary(fc.hexaString({ minLength: 64, maxLength: 64 }), arbName, {
        maxKeys: 3,
      }),
    });

    // Any value at all: null, primitives, arrays, odd objects.
    const arbAnything = fc.anything();
    // Wrong types at the exact places the guard checks.
    const arbWrongList = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.string(),
      fc.integer(),
      fc.dictionary(fc.string(), fc.string()),
      fc.array(fc.oneof(fc.integer(), fc.constant(null), fc.array(fc.string()), fc.object())),
      fc.tuple(arbName, fc.integer()).map(([s, n]) => [s, n]),
    );
    const arbWrongConfusions = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.string(),
      fc.integer(),
      fc.array(fc.string()),
      fc.dictionary(fc.string(), fc.oneof(fc.integer(), fc.constant(null), fc.array(fc.string()))),
    );
    const arbMutated = fc.oneof(
      fc.tuple(arbValidData, arbWrongList).map(([d, w]) => ({
        ...d,
        popular: { ...d.popular, npm: w },
      })),
      fc.tuple(arbValidData, arbWrongList).map(([d, w]) => ({
        ...d,
        popular: { ...d.popular, pypi: w },
      })),
      fc.tuple(arbValidData, arbWrongList).map(([d, w]) => ({ ...d, popular: w })),
      fc.tuple(arbValidData, arbWrongConfusions).map(([d, w]) => ({ ...d, confusions: w })),
      arbValidData.map(({ popular }) => ({ popular })),
      arbValidData.map(({ confusions }) => ({ confusions })),
    );

    const arbMalformed = fc
      .oneof(arbAnything, arbMutated)
      .filter((v) => !hasValidShape(v));

    await fc.assert(
      fc.asyncProperty(arbMalformed, arbName, arbEcosystem, fc.boolean(), async (data, name, eco, offline) => {
        const provider = createNameProvider(data);
        const signals = await provider.collect(ref(name, eco), ctx(offline));
        expect(signals).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});