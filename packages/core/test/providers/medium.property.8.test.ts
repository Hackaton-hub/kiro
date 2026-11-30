import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mediumProviderFactory } from '../../src/providers/medium.js';
import type { callGroq } from '../../src/seance/groqClient.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

// Feature: s6-medium, Property 8: Timeout is taken from the context
// **Validates: Requirements 7.3, 7.5**

type CallArgs = Parameters<typeof callGroq>;

let fixturesDir: string;

const ref: PackageRef = {
  ecosystem: 'npm',
  name: 'demo-pkg',
  normalizedName: 'demo-pkg',
  source: 'cli',
  intent: 'parse command line arguments',
};

beforeAll(async () => {
  // A throwaway fixtures dir: committed fixtures are never touched.
  fixturesDir = await mkdtemp(join(tmpdir(), 'medium-p8-'));
  await mkdir(join(fixturesDir, 'registry'), { recursive: true });
  await writeFile(
    join(fixturesDir, 'registry', 'npm__demo-pkg.json'),
    JSON.stringify({ status: 200, description: 'A harmless demo package.' }),
    'utf8',
  );
});

afterAll(async () => {
  await rm(fixturesDir, { recursive: true, force: true, maxRetries: 3 });
});

describe('Medium Property 8: timeout is taken from the context', () => {
  it('Feature: s6-medium, Property 8: callGroq receives ctx.timeoutMs and maxRetries 0', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 600_000 }), async (timeoutMs) => {
        const calls: CallArgs[] = [];
        // A failed call writes no cache, so every run reaches the Groq mock.
        const mock = (async (...args: CallArgs) => {
          calls.push(args);
          return { ok: false, reason: 'timeout' } as const;
        }) as typeof callGroq;

        const provider = mediumProviderFactory({ callGroq: mock, getApiKey: () => 'test-key' });
        const ctx: CheckContext = { now: new Date('2026-11-26T00:00:00Z'), offline: false, timeoutMs, fixturesDir };

        const signals = await provider.collect(ref, ctx);

        expect(signals).toEqual([]);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.[3]).toBe(timeoutMs);
        expect(calls[0]?.[4]).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});
