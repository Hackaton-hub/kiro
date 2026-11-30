import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mediumProviderFactory } from '../../src/providers/medium.js';
import type { callGroq } from '../../src/seance/groqClient.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

// Feature: s6-medium, Property 9: collect never rejects and never favours
// **Validates: Requirements 8.1, 8.2**

type Behaviour =
  | { kind: 'valid'; coherent: boolean }
  | { kind: 'invalid-text'; text: string }
  | { kind: 'failed'; reason: 'timeout' | 'http_error' | 'retries_exhausted' }
  | { kind: 'throws'; value: unknown }
  | { kind: 'rejects'; value: unknown }
  | { kind: 'garbage-result'; value: unknown };

let root: string;
let counter = 0;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'medium-p9-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

const behaviourArb: fc.Arbitrary<Behaviour> = fc.oneof(
  fc.record({ kind: fc.constant('valid' as const), coherent: fc.boolean() }),
  fc.record({ kind: fc.constant('invalid-text' as const), text: fc.string() }),
  fc.record({
    kind: fc.constant('failed' as const),
    reason: fc.constantFrom('timeout' as const, 'http_error' as const, 'retries_exhausted' as const),
  }),
  fc.record({ kind: fc.constant('throws' as const), value: fc.anything() }),
  fc.record({ kind: fc.constant('rejects' as const), value: fc.anything() }),
  fc.record({ kind: fc.constant('garbage-result' as const), value: fc.anything() }),
);

function buildMock(b: Behaviour): typeof callGroq {
  return ((async () => {
    switch (b.kind) {
      case 'valid':
        return {
          ok: true,
          text: JSON.stringify({
            coherent: b.coherent,
            detectedIntent: 'intent',
            actualFunction: 'does something else',
            justification: 'because',
          }),
        };
      case 'invalid-text':
        return { ok: true, text: b.text };
      case 'failed':
        return { ok: false, reason: b.reason };
      case 'throws':
        throw b.value;
      case 'rejects':
        return Promise.reject(b.value);
      case 'garbage-result':
        return b.value;
    }
  }) as unknown) as typeof callGroq;
}

// Behaviours that can never lead to a signal.
const isFailure = (b: Behaviour): boolean => b.kind !== 'valid' && b.kind !== 'invalid-text' && b.kind !== 'garbage-result';

const fixtureArb = fc.oneof(
  fc.constant<string | undefined>(undefined), // missing fixture
  fc.string(), // not JSON (almost always)
  fc.json(), // JSON of any shape
  fc.constant(JSON.stringify({ status: 200, description: 'A harmless demo package.' })),
  fc.constant(JSON.stringify({ status: 200, description: 42, 'dist-tags': { latest: 1 }, versions: 'x' })),
);

const refArb: fc.Arbitrary<PackageRef> = fc.record({
  ecosystem: fc.constantFrom('npm' as const, 'pypi' as const),
  name: fc.string(),
  normalizedName: fc.constantFrom('demo-pkg', '../evil', '/abs', '', 'Weird Name\u0000'),
  version: fc.option(fc.string(), { nil: undefined }),
  source: fc.constantFrom('hook' as const, 'manifest' as const, 'mcp' as const, 'cli' as const, 'web' as const),
  intent: fc.option(fc.oneof(fc.string(), fc.constant(''), fc.constant('   ')), { nil: undefined }),
});

const ctxArb = fc.record({
  now: fc.oneof(
    fc.date({ noInvalidDate: true }),
    fc.constant(new Date(Number.NaN)),
    fc.constant(undefined as unknown as Date),
  ),
  offline: fc.boolean(),
  timeoutMs: fc.oneof(fc.integer(), fc.constantFrom(0, -1, Number.NaN, Infinity, 1.5)),
  dirMode: fc.constantFrom('temp' as const, 'undefined' as const, 'missing' as const),
  model: fc.option(fc.string(), { nil: undefined }),
});

describe('Medium Property 9: collect never rejects and never favours', () => {
  it('Feature: s6-medium, Property 9: collect resolves, emits only weak medium.incoherent, empty on mock failure', async () => {
    await fc.assert(
      fc.asyncProperty(
        refArb,
        ctxArb,
        behaviourArb,
        fixtureArb,
        fc.option(fc.string(), { nil: undefined }), // garbage cache content
        fc.boolean(), // API key present
        async (ref, c, behaviour, fixture, garbageCache, hasKey) => {
          // Fresh directory per run so a cache from one run cannot leak into another.
          const dir = join(root, `run-${counter++}`);
          await mkdir(join(dir, 'registry'), { recursive: true });
          await mkdir(join(dir, 'medium'), { recursive: true });
          if (fixture !== undefined) {
            await writeFile(join(dir, 'registry', `${ref.ecosystem}__demo-pkg.json`), fixture, 'utf8');
          }
          if (garbageCache !== undefined) {
            await writeFile(join(dir, 'medium', `${ref.ecosystem}__demo-pkg.json`), garbageCache, 'utf8');
          }

          const ctx = {
            now: c.now,
            offline: c.offline,
            timeoutMs: c.timeoutMs,
            fixturesDir: c.dirMode === 'temp' ? dir : c.dirMode === 'missing' ? join(dir, 'nope') : undefined,
            model: c.model,
          } as CheckContext;

          const provider = mediumProviderFactory({
            callGroq: buildMock(behaviour),
            getApiKey: () => (hasKey ? 'test-key' : undefined),
          });

          const signals = await provider.collect(ref, ctx); // must resolve

          expect(Array.isArray(signals)).toBe(true);
          expect(signals.length).toBeLessThanOrEqual(1);
          for (const s of signals) {
            expect(s.id).toBe('medium.incoherent');
            expect(s.organ).toBe('medium');
            expect(s.strength).toBe('weak');
            expect(s.evidence.length).toBeGreaterThanOrEqual(1);
          }
          // A thrown, rejected or failed call can never produce a signal.
          if (isFailure(behaviour)) expect(signals).toEqual([]);
          // A coherent answer or a garbage answer is neutral too.
          if (behaviour.kind === 'valid' && behaviour.coherent) expect(signals).toEqual([]);

          await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        },
      ),
      { numRuns: 150 },
    );
  }, 20000);
});
