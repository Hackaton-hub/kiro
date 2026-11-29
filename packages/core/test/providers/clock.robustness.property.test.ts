import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clockProviderFactory } from '../../src/providers/clock.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

// Feature: s5-clock, Property 5: Collect never throws and stays silent without reliable data
// Properties use a temp directory under the OS temp dir. No real network call is made.

const PKG = 'robust-pkg';
const NUM_RUNS = 100;

let dir: string;
let fixturesDir: string;
let registryFile: string;
let clockDataFile: string;

const validData = [
  {
    model: 'fixture/model-a',
    provider: 'Example',
    cutoff: '2024-06',
    source: 'https://example.invalid/a',
  },
  {
    model: 'fixture/model-b',
    provider: 'Example',
    cutoff: '2025-01',
    source: 'https://example.invalid/b',
  },
];

const ref = (name: string, normalizedName: string = PKG): PackageRef => ({
  ecosystem: 'npm',
  name,
  normalizedName,
  source: 'cli',
});

const makeCtx = (over: Partial<CheckContext> = {}): CheckContext => ({
  now: new Date('2026-11-30T10:00:00.000Z'),
  offline: true,
  timeoutMs: 4000,
  fixturesDir,
  ...over,
});

const writeRegistry = (doc: string) => writeFile(registryFile, doc, 'utf8');
const writeCreated = (created: unknown) =>
  writeRegistry(JSON.stringify({ status: 200, body: { time: { created } } }));
const writeClockData = (data: string) => writeFile(clockDataFile, data, 'utf8');
const provider = () => clockProviderFactory({ clockDataPath: clockDataFile });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'clock-robust-'));
  fixturesDir = join(dir, 'fixtures');
  await mkdir(join(fixturesDir, 'registry'), { recursive: true });
  registryFile = join(fixturesDir, 'registry', `npm__${PKG}.json`);
  clockDataFile = join(dir, 'clock.json');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const model = fc.option(fc.string({ maxLength: 40 }), { nil: undefined });

// Values for `time.created` that can never be read as a date.
const unusableCreated = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.boolean(),
  fc.integer(),
  fc.array(fc.integer(), { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 5 }), fc.integer(), { maxKeys: 3 }),
  fc.string({ maxLength: 30 }).filter((s) => Number.isNaN(new Date(s).getTime())),
);

describe('Property 5: Collect never throws and stays silent without reliable data', () => {
  it('resolves without throwing for arbitrary time.created and ctx.model values', async () => {
    await writeClockData(JSON.stringify(validData));
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), model, fc.string({ maxLength: 20 }), async (value, m, name) => {
        await writeCreated(value);
        const signals = await provider().collect(ref(name), makeCtx({ model: m }));
        expect(Array.isArray(signals)).toBe(true);
        expect(signals.length).toBeLessThanOrEqual(1);
        for (const s of signals) {
          expect(s.id).toBe('clock.born_after_cutoff');
          expect(s.evidence.length).toBeGreaterThanOrEqual(1);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('resolves for arbitrary raw registry file content and arbitrary normalizedName', async () => {
    await writeClockData(JSON.stringify(validData));
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 60 }), fc.string({ maxLength: 20 }), model, async (raw, norm, m) => {
        await writeRegistry(raw);
        const signals = await provider().collect(ref('x', norm), makeCtx({ model: m }));
        expect(Array.isArray(signals)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns [] when time.created is missing or cannot be parsed', async () => {
    await writeClockData(JSON.stringify(validData));
    await fc.assert(
      fc.asyncProperty(unusableCreated, model, async (value, m) => {
        await writeCreated(value);
        expect(await provider().collect(ref(PKG), makeCtx({ model: m }))).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns [] when the Registry_Document is not an object or has no time field', async () => {
    await writeClockData(JSON.stringify(validData));
    await fc.assert(
      fc.asyncProperty(
        fc.jsonValue().filter((v) => typeof v !== 'object' || v === null || Array.isArray(v)),
        async (doc) => {
          await writeRegistry(JSON.stringify(doc));
          expect(await provider().collect(ref(PKG), makeCtx())).toEqual([]);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns [] when ctx.fixturesDir is undefined, whatever the other inputs', async () => {
    await writeClockData(JSON.stringify(validData));
    await writeCreated('2030-01-01T00:00:00.000Z');
    await fc.assert(
      fc.asyncProperty(fc.boolean(), model, fc.string({ maxLength: 20 }), async (offline, m, name) => {
        const ctx = makeCtx({ offline, model: m });
        delete ctx.fixturesDir;
        expect(await provider().collect(ref(name), ctx)).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns [] when Clock_Data holds no valid Cutoff_Row', async () => {
    await writeCreated('2030-01-01T00:00:00.000Z');
    const badCutoff = fc
      .string({ maxLength: 12 })
      .filter((s) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(s));
    const badRow = fc.record({
      model: fc.string({ maxLength: 10 }),
      provider: fc.string({ maxLength: 10 }),
      cutoff: fc.oneof(badCutoff, fc.constant('2024-13'), fc.constant('2024-00'), fc.integer()),
      source: fc.string({ maxLength: 10 }),
    });
    const noValidData = fc.oneof(
      fc.array(badRow, { maxLength: 4 }),
      fc.jsonValue().filter((v) => !Array.isArray(v)),
      fc.array(fc.oneof(fc.constant(null), fc.integer(), fc.string({ maxLength: 5 })), { maxLength: 4 }),
    );
    await fc.assert(
      fc.asyncProperty(noValidData, model, async (data, m) => {
        await writeClockData(JSON.stringify(data));
        expect(await provider().collect(ref(PKG), makeCtx({ model: m }))).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns [] when Clock_Data is missing or is not valid JSON', async () => {
    await writeCreated('2030-01-01T00:00:00.000Z');
    await writeClockData('not json {');
    expect(await provider().collect(ref(PKG), makeCtx())).toEqual([]);
    const missing = clockProviderFactory({ clockDataPath: join(dir, 'does-not-exist.json') });
    expect(await missing.collect(ref(PKG), makeCtx())).toEqual([]);
  });
});
