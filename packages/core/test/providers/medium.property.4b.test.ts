import * as fc from 'fast-check';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mediumCachePath, mediumProviderFactory, parseMediumAnswer } from '../../src/providers/medium.js';
import { fixturePath } from '../../src/seance/existenceChecker.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

// Feature: s6-medium, Property 4: Invalid answers never produce a signal (collect part)
// **Validates: Requirements 4.2, 4.3, 4.4**

const requiredFields = ['coherent', 'detectedIntent', 'actualFunction', 'justification'] as const;

const validAnswerArb = fc.record({
  coherent: fc.boolean(),
  detectedIntent: fc.string({ maxLength: 20 }),
  actualFunction: fc.string({ maxLength: 20 }),
  justification: fc.string({ maxLength: 20 }),
});

// Never a boolean / never a string, so wrong for any field.
const nonBooleanArb = fc.oneof(
  fc.string({ maxLength: 10 }),
  fc.integer(),
  fc.constant(null),
  fc.constantFrom('true', 'false'),
);
const nonStringArb = fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.constant({}));

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const nonJsonArb = fc.string({ maxLength: 60 }).filter((t) => !t.includes('```') && !isJson(t));
const nonObjectJsonArb = fc
  .oneof(fc.integer(), fc.string({ maxLength: 20 }), fc.boolean(), fc.constant(null), fc.array(fc.integer(), { maxLength: 3 }))
  .map((v) => JSON.stringify(v));
const missingFieldArb = fc
  .tuple(validAnswerArb, fc.constantFrom(...requiredFields))
  .map(([answer, field]) => {
    const { [field]: _removed, ...rest } = answer;
    return JSON.stringify(rest);
  });
const wrongTypeArb = fc
  .tuple(validAnswerArb, fc.constantFrom(...requiredFields), nonBooleanArb, nonStringArb)
  .map(([answer, field, badBool, badString]) =>
    JSON.stringify({ ...answer, [field]: field === 'coherent' ? badBool : badString }),
  );

const invalidTextArb = fc.oneof(nonJsonArb, nonObjectJsonArb, missingFieldArb, wrongTypeArb);

const ecosystemArb = fc.constantFrom<Ecosystem>('npm', 'pypi');
const nameArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
const intentArb = fc.stringMatching(/^[a-z]{1,20}$/);

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'medium-p4b-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

describe('Medium Property 4: invalid answers never produce a signal (collect)', () => {
  it('Feature: s6-medium, Property 4: invalid Groq text gives [] and writes no cache file', async () => {
    let counter = 0;
    await fc.assert(
      fc.asyncProperty(ecosystemArb, nameArb, intentArb, invalidTextArb, async (ecosystem, name, intent, text) => {
        // The generated text must really be invalid for the parser.
        expect(parseMediumAnswer(text)).toBeUndefined();

        const fixturesDir = join(root, `run-${counter++}`);
        await mkdir(join(fixturesDir, 'registry'), { recursive: true });
        await writeFile(
          fixturePath(fixturesDir, ecosystem, name),
          JSON.stringify({
            status: 200,
            description: 'A harmless fake package.',
            'dist-tags': { latest: '1.0.0' },
            versions: { '1.0.0': { scripts: {} } },
          }),
          'utf8',
        );

        const ref: PackageRef = { ecosystem, name, normalizedName: name, source: 'cli', intent };
        const ctx: CheckContext = { now: new Date('2026-11-26T12:00:00Z'), offline: false, timeoutMs: 4000, fixturesDir };

        const callGroq = vi.fn(async () => ({ ok: true as const, text }));
        const provider = mediumProviderFactory({ callGroq, getApiKey: () => 'test-key' });

        const signals = await provider.collect(ref, ctx);

        expect(callGroq).toHaveBeenCalledTimes(1);
        expect(signals).toEqual([]);
        expect(existsSync(mediumCachePath(fixturesDir, ref))).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});
