import * as fc from 'fast-check';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mediumProviderFactory } from '../../src/providers/medium.js';
import type { MediumAnswer } from '../../src/providers/medium.js';
import { fixturePath } from '../../src/seance/existenceChecker.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

// Feature: s6-medium, Property 7: Online answers are cached and replayable offline
// **Validates: Requirements 6.4**

const textArb = fc.string({ maxLength: 40 });

const answerArb: fc.Arbitrary<MediumAnswer> = fc
  .record(
    {
      coherent: fc.boolean(),
      detectedIntent: textArb,
      actualFunction: textArb,
      suggestion: textArb,
      justification: textArb,
    },
    { requiredKeys: ['coherent', 'detectedIntent', 'actualFunction', 'justification'] },
  )
  .map((a) => a as MediumAnswer);

const ecosystemArb = fc.constantFrom<Ecosystem[]>('npm', 'pypi');
const nameArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
const intentArb = fc.stringMatching(/^[a-z]{1,20}$/);

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'medium-p7-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

describe('Medium Property 7: online answers are cached and replayable offline', () => {
  it('Feature: s6-medium, Property 7: an offline call returns the same result as the online call', async () => {
    let counter = 0;
    await fc.assert(
      fc.asyncProperty(ecosystemArb, nameArb, intentArb, answerArb, async (ecosystem, name, intent, answer) => {
        // Fresh fixtures dir per run, so no cache file exists before the online call.
        const fixturesDir = join(root, `run-${counter++}`);
        const registryFile = fixturePath(fixturesDir, ecosystem, name);
        await mkdir(join(fixturesDir, 'registry'), { recursive: true });
        await writeFile(
          registryFile,
          JSON.stringify({
            status: 200,
            description: 'A harmless fake package.',
            'dist-tags': { latest: '1.0.0' },
            versions: { '1.0.0': { scripts: {} } },
          }),
          'utf8',
        );

        const ref: PackageRef = { ecosystem, name, normalizedName: name, source: 'cli', intent };
        const now = new Date('2026-11-26T12:00:00Z');
        const base: Omit<CheckContext, 'offline'> = { now, timeoutMs: 4000, fixturesDir };

        const callGroq = vi.fn(async () => ({ ok: true as const, text: JSON.stringify(answer) }));
        const provider = mediumProviderFactory({ callGroq, getApiKey: () => 'test-key' });

        const online = await provider.collect(ref, { ...base, offline: false });
        expect(callGroq).toHaveBeenCalledTimes(1);

        const offline = await provider.collect(ref, { ...base, offline: true });
        expect(callGroq).toHaveBeenCalledTimes(1);
        expect(offline).toEqual(online);

        // A fresh provider with no Groq at all must replay the same answer from disk.
        const failingGroq = vi.fn(async () => ({ ok: false as const, reason: 'http_error' as const }));
        const replay = await mediumProviderFactory({ callGroq: failingGroq, getApiKey: () => undefined }).collect(
          ref,
          { ...base, offline: true },
        );
        expect(failingGroq).not.toHaveBeenCalled();
        expect(replay).toEqual(online);
      }),
      { numRuns: 100 },
    );
  }, 20000);
});
