import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clockProvider, clockProviderFactory, DEFAULT_CLOCK_DATA_PATH } from '../../src/providers/clock.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const fixturesDir = join(repoRoot, 'demo', 'fixtures');
const fixtureClockData = join(fixturesDir, 'clock', 'clock.json');

const ctx: CheckContext = {
  now: new Date('2026-11-30T10:00:00.000Z'),
  offline: true,
  timeoutMs: 4000,
  fixturesDir,
};

const ref = (name: string, normalizedName = name): PackageRef => ({
  ecosystem: 'npm',
  name,
  normalizedName,
  source: 'cli',
});

const provider = (clockDataPath = fixtureClockData) => clockProviderFactory({ clockDataPath });

const tempDirs: string[] = [];

// Builds a temp fixtures dir holding one registry document.
async function tempFixtures(fileName: string, doc: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'clock-test-'));
  tempDirs.push(dir);
  await mkdir(join(dir, 'registry'), { recursive: true });
  await writeFile(join(dir, 'registry', fileName), JSON.stringify(doc), 'utf8');
  return dir;
}

const created = (iso: string) => ({ status: 200, body: { time: { created: iso } } });

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('clockProvider', () => {
  it('declares the clock organ', () => {
    expect(clockProvider.organ).toBe('clock');
  });

  it('emits one weak signal for a package created after the cutoff', async () => {
    const signals = await provider().collect(ref('demo-clock-new'), ctx);
    expect(signals).toHaveLength(1);
    const [s] = signals;
    expect(s?.id).toBe('clock.born_after_cutoff');
    expect(s?.organ).toBe('clock');
    expect(s?.strength).toBe('weak');
    expect(s?.summary).toContain('demo-clock-new');
    expect(s?.evidence.length).toBeGreaterThanOrEqual(1);
    expect(s?.evidence.map((e) => e.observedAt)).toEqual(
      s?.evidence.map(() => '2026-11-30T10:00:00.000Z'),
    );
    expect(s?.evidence[0]?.source).toBe(
      'https://models.example.invalid/demo-model-late/cutoff',
    );
  });

  // Regression: the "first published" source used to be the absolute fixture path,
  // which leaked the local home folder into the committed demo verdicts.
  it('cites the registry fixture by file name, never by absolute path', async () => {
    const [s] = await provider().collect(ref('demo-clock-new'), ctx);
    const published = s?.evidence.find((e) => e.label === 'first published');
    expect(published?.source).toBe('fixtures:registry/npm__demo-clock-new.json');
    expect(published?.source).not.toContain(fixturesDir);
  });

  it('returns [] for a package created before the cutoff', async () => {
    expect(await provider().collect(ref('demo-clock-old'), ctx)).toEqual([]);
  });

  it('returns [] when time.created is missing', async () => {
    expect(await provider().collect(ref('demo-clock-no-created'), ctx)).toEqual([]);
  });

  it('returns [] when time.created is not a date', async () => {
    expect(await provider().collect(ref('demo-clock-bad-created'), ctx)).toEqual([]);
  });

  it('returns [] when the registry document is missing', async () => {
    expect(await provider().collect(ref('demo-clock-does-not-exist'), ctx)).toEqual([]);
  });

  describe('Clock_Data problems', () => {
    it('returns [] when the file is missing', async () => {
      const missing = join(fixturesDir, 'clock', 'nope.json');
      expect(await provider(missing).collect(ref('demo-clock-new'), ctx)).toEqual([]);
    });

    it('returns [] when the array is empty', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'clock-data-'));
      tempDirs.push(dir);
      const file = join(dir, 'clock.json');
      await writeFile(file, '[]', 'utf8');
      expect(await provider(file).collect(ref('demo-clock-new'), ctx)).toEqual([]);
    });

    it('returns [] when the JSON is malformed', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'clock-data-'));
      tempDirs.push(dir);
      const file = join(dir, 'clock.json');
      await writeFile(file, '{ not json', 'utf8');
      expect(await provider(file).collect(ref('demo-clock-new'), ctx)).toEqual([]);
    });

    it('returns [] when every row has an invalid cutoff', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'clock-data-'));
      tempDirs.push(dir);
      const file = join(dir, 'clock.json');
      const row = { model: 'm', provider: 'p', cutoff: '2024-13', source: 'https://x.invalid' };
      await writeFile(file, JSON.stringify([row]), 'utf8');
      expect(await provider(file).collect(ref('demo-clock-new'), ctx)).toEqual([]);
    });
  });

  describe('model selection', () => {
    // Created in 2024-10: after the early cutoff (2024-06), before the late one (2025-01).
    it('uses the row of ctx.model when it matches exactly', async () => {
      const dir = await tempFixtures('npm__mid-pkg.json', created('2024-10-01T00:00:00.000Z'));
      const early = await provider().collect(ref('mid-pkg'), {
        ...ctx,
        fixturesDir: dir,
        model: 'demo/model-early',
      });
      expect(early).toHaveLength(1);
      const late = await provider().collect(ref('mid-pkg'), {
        ...ctx,
        fixturesDir: dir,
        model: 'demo/model-late',
      });
      expect(late).toEqual([]);
    });

    it('falls back to the most recent cutoff when ctx.model is absent', async () => {
      const dir = await tempFixtures('npm__mid-pkg.json', created('2024-10-01T00:00:00.000Z'));
      expect(await provider().collect(ref('mid-pkg'), { ...ctx, fixturesDir: dir })).toEqual([]);
    });

    it('falls back to the most recent cutoff when ctx.model is unknown', async () => {
      const dir = await tempFixtures('npm__mid-pkg.json', created('2024-10-01T00:00:00.000Z'));
      const signals = await provider().collect(ref('mid-pkg'), {
        ...ctx,
        fixturesDir: dir,
        model: 'unknown/model',
      });
      expect(signals).toEqual([]);
    });
  });

  it('looks up the fixture by normalizedName, not name', async () => {
    const dir = await tempFixtures('npm__norm-name.json', created('2026-11-28T00:00:00.000Z'));
    const hit = await provider().collect(ref('Norm_Name', 'norm-name'), { ...ctx, fixturesDir: dir });
    expect(hit).toHaveLength(1);
    const miss = await provider().collect(ref('norm-name', 'other-name'), { ...ctx, fixturesDir: dir });
    expect(miss).toEqual([]);
  });

  it('returns [] when offline and fixturesDir is undefined', async () => {
    const { fixturesDir: _omit, ...noFixtures } = ctx;
    expect(await provider().collect(ref('demo-clock-new'), noFixtures)).toEqual([]);
  });

  it.each([true, false])('never calls fetch (offline=%s)', async (offline) => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await provider().collect(ref('demo-clock-new'), { ...ctx, offline });
    await provider().collect(ref('demo-clock-old'), { ...ctx, offline });
    expect(spy).not.toHaveBeenCalled();
  });

  it('does not flag a package created on the last day of the cutoff month', async () => {
    const dir = await tempFixtures('npm__edge-pkg.json', created('2025-01-31T23:59:59.000Z'));
    const signals = await provider().collect(ref('edge-pkg'), { ...ctx, fixturesDir: dir });
    expect(signals).toEqual([]);
  });

  it('flags a package created on the first day after the cutoff month', async () => {
    const dir = await tempFixtures('npm__edge-pkg.json', created('2025-02-01T00:00:00.000Z'));
    const signals = await provider().collect(ref('edge-pkg'), { ...ctx, fixturesDir: dir });
    expect(signals).toHaveLength(1);
  });
});

describe('data/clock.json', () => {
  it('is a sourced array with valid rows', async () => {
    const raw: unknown = JSON.parse(await readFile(join(repoRoot, 'data', 'clock.json'), 'utf8'));
    expect(Array.isArray(raw)).toBe(true);
    const rows = raw as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    for (const row of rows) {
      for (const key of ['model', 'provider', 'cutoff', 'source']) {
        expect(typeof row[key]).toBe('string');
      }
      expect(row['cutoff']).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
      expect(row['source']).toMatch(/^https:\/\//);
    }
  });
});

// Regression: the default path used to be the relative "data/clock.json", so the Clock
// went silent whenever the working directory was not the repository root (pnpm demo,
// pnpm demo:build and the hook all run inside packages/cli).
describe('DEFAULT_CLOCK_DATA_PATH', () => {
  it('is absolute and points at data/clock.json at the repository root', async () => {
    expect(DEFAULT_CLOCK_DATA_PATH).toBe(join(repoRoot, 'data', 'clock.json'));
    const raw: unknown = JSON.parse(await readFile(DEFAULT_CLOCK_DATA_PATH, 'utf8'));
    expect(Array.isArray(raw)).toBe(true);
  });
});
