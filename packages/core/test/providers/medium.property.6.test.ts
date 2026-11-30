import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mediumCachePath, mediumProviderFactory } from '../../src/providers/medium.js';
import type { MediumAnswer } from '../../src/providers/medium.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

// Feature: s6-medium, Property 6: Cache first, and offline reads only the cache
// **Validates: Requirements 6.1, 6.2, 6.3**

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
  fixturesDir = await mkdtemp(join(tmpdir(), 'medium-p6-'));
  await mkdir(join(fixturesDir, 'registry'), { recursive: true });
  await cp(join(COMMITTED_FIXTURES, REGISTRY_FILE), join(fixturesDir, REGISTRY_FILE));
  cachePath = mediumCachePath(fixturesDir, ref);
});

afterAll(async () => {
  await rm(fixturesDir, { recursive: true, force: true, maxRetries: 3 });
});

const answerArb: fc.Arbitrary<MediumAnswer> = fc
  .record(
    {
      coherent: fc.boolean(),
      detectedIntent: fc.string({ maxLength: 40 }),
      actualFunction: fc.string({ minLength: 1, maxLength: 60 }),
      suggestion: fc.string({ maxLength: 30 }),
      justification: fc.string({ maxLength: 60 }),
    },
    { requiredKeys: ['coherent', 'detectedIntent', 'actualFunction', 'justification'] },
  );

function makeContext(offline: boolean, now: Date): CheckContext {
  return { now, offline, timeoutMs: 4000, fixturesDir };
}

function makeProvider() {
  // A call would mean the cache was ignored, so the mock fails loudly if used.
  const callGroq = vi.fn(async () => ({ ok: false as const, reason: 'http_error' as const }));
  const provider = mediumProviderFactory({
    callGroq: callGroq as never,
    getApiKey: () => 'test-key',
  });
  return { provider, callGroq };
}

const nowArb = fc.date({
  min: new Date('2020-01-01T00:00:00Z'),
  max: new Date('2030-01-01T00:00:00Z'),
  noInvalidDate: true,
});

describe('Medium Property 6: cache first, offline reads only the cache', () => {
  it('Feature: s6-medium, Property 6: a valid cached answer is used without calling Groq', async () => {
    await fc.assert(
      fc.asyncProperty(answerArb, fc.boolean(), nowArb, async (answer, offline, now) => {
        await mkdir(join(fixturesDir, 'medium'), { recursive: true });
        await writeFile(cachePath, JSON.stringify(answer), 'utf8');

        const { provider, callGroq } = makeProvider();
        const signals = await provider.collect(ref, makeContext(offline, now));

        expect(callGroq).not.toHaveBeenCalled();
        if (answer.coherent) {
          expect(signals).toEqual([]);
        } else {
          expect(signals).toHaveLength(1);
          const signal = signals[0]!;
          expect(signal.id).toBe('medium.incoherent');
          expect(signal.evidence.some((e) => e.value === answer.actualFunction && e.source === cachePath)).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: s6-medium, Property 6: offline without a valid cache gives an empty list and no call', async () => {
    const invalidCacheArb = fc.oneof(
      fc.constant<string | undefined>(undefined),
      fc.constant<string | undefined>('{not json'),
      fc.constant<string | undefined>('{"coherent": "no"}'),
      fc.string({ maxLength: 30 }).filter((s) => {
        try {
          JSON.parse(s);
          return false;
        } catch {
          return true;
        }
      }),
    );

    await fc.assert(
      fc.asyncProperty(invalidCacheArb, nowArb, async (content, now) => {
        await rm(cachePath, { force: true });
        if (content !== undefined) {
          await mkdir(join(fixturesDir, 'medium'), { recursive: true });
          await writeFile(cachePath, content, 'utf8');
        }

        const { provider, callGroq } = makeProvider();
        const signals = await provider.collect(ref, makeContext(true, now));

        expect(signals).toEqual([]);
        expect(callGroq).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});
