import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mediumCachePath, mediumProviderFactory } from '../../src/providers/medium.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

// Feature: s6-medium, Property 1: Signal appears exactly when the answer is valid and incoherent
// **Validates: Requirements 1.3, 1.4, 2.1, 2.2, 8.3**

const COMMITTED_FIXTURES = join(__dirname, '..', '..', '..', '..', 'demo', 'fixtures');
const REGISTRY_FILE = join('registry', 'npm__demo-possessed-lib.json');

const ref: PackageRef = {
  ecosystem: 'npm',
  name: 'demo-possessed-lib',
  normalizedName: 'demo-possessed-lib',
  source: 'cli',
  intent: 'parse YAML front matter',
};

let fixturesDir: string;
let cachePath: string;

beforeAll(async () => {
  // Work on a copy: the committed fixtures are never modified.
  fixturesDir = await mkdtemp(join(tmpdir(), 'medium-p1-'));
  await mkdir(join(fixturesDir, 'registry'), { recursive: true });
  await cp(join(COMMITTED_FIXTURES, REGISTRY_FILE), join(fixturesDir, REGISTRY_FILE));
  cachePath = mediumCachePath(fixturesDir, ref);
});

afterAll(async () => {
  await rm(fixturesDir, { recursive: true, force: true, maxRetries: 3 });
});

const str = fc.string({ maxLength: 40 });

// Raw text a model could return, with the expected outcome of "valid and incoherent".
const answerTextArb: fc.Arbitrary<{ text: string; expectSignal: boolean }> = fc.oneof(
  // Valid answers, coherent or not.
  fc
    .record(
      { coherent: fc.boolean(), detectedIntent: str, actualFunction: str, suggestion: str, justification: str },
      { requiredKeys: ['coherent', 'detectedIntent', 'actualFunction', 'justification'] },
    )
    .map((a) => ({ text: JSON.stringify(a), expectSignal: !a.coherent })),
  // Non-boolean coherent.
  fc
    .record({
      coherent: fc.oneof(fc.constantFrom('false', 'no', 0, null), str),
      detectedIntent: str,
      actualFunction: str,
      justification: str,
    })
    .map((a) => ({ text: JSON.stringify(a), expectSignal: false })),
  // A required field missing.
  fc
    .tuple(
      fc.boolean(),
      fc.constantFrom('detectedIntent', 'actualFunction', 'justification'),
      str,
    )
    .map(([coherent, missing, value]) => {
      const body: Record<string, unknown> = { coherent, detectedIntent: value, actualFunction: value, justification: value };
      delete body[missing];
      return { text: JSON.stringify(body), expectSignal: false };
    }),
  // Not JSON at all.
  fc
    .constantFrom('not json', '', 'The package is incoherent.', '{"coherent": false', '[]', 'null')
    .map((text) => ({ text, expectSignal: false })),
);

const nowArb = fc.date({
  min: new Date('2020-01-01T00:00:00Z'),
  max: new Date('2030-01-01T00:00:00Z'),
  noInvalidDate: true,
});

function makeContext(now: Date): CheckContext {
  return { now, offline: false, timeoutMs: 4000, fixturesDir };
}

describe('Medium Property 1: signal condition', () => {
  it('Feature: s6-medium, Property 1: one weak medium.incoherent signal iff the answer is valid and incoherent', async () => {
    await fc.assert(
      fc.asyncProperty(answerTextArb, nowArb, async ({ text, expectSignal }, now) => {
        await rm(cachePath, { force: true });
        const callGroq = vi.fn(async () => ({ ok: true as const, text }));
        const provider = mediumProviderFactory({ callGroq: callGroq as never, getApiKey: () => 'test-key' });

        const signals = await provider.collect(ref, makeContext(now));

        expect(signals).toHaveLength(expectSignal ? 1 : 0);
        for (const signal of signals) {
          expect(signal.id).toBe('medium.incoherent');
          expect(signal.organ).toBe('medium');
          expect(signal.strength).toBe('weak');
          expect(signal.evidence.length).toBeGreaterThanOrEqual(1);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: s6-medium, Property 1: the same condition holds for answers read from the cache', async () => {
    await fc.assert(
      fc.asyncProperty(answerTextArb, fc.boolean(), nowArb, async ({ text, expectSignal }, offline, now) => {
        await mkdir(join(fixturesDir, 'medium'), { recursive: true });
        await writeFile(cachePath, text, 'utf8');
        // Online without a usable cache must not fall back to a favourable result.
        const callGroq = vi.fn(async () => ({ ok: false as const, reason: 'http_error' as const }));
        const provider = mediumProviderFactory({ callGroq: callGroq as never, getApiKey: () => 'test-key' });

        const signals = await provider.collect(ref, { ...makeContext(now), offline });

        expect(signals).toHaveLength(expectSignal ? 1 : 0);
        for (const signal of signals) {
          expect(signal.id).toBe('medium.incoherent');
          expect(signal.organ).toBe('medium');
          expect(signal.strength).toBe('weak');
          expect(signal.evidence.length).toBeGreaterThanOrEqual(1);
        }
      }),
      { numRuns: 100 },
    );
  });
});
