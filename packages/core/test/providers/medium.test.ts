import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mediumProvider, mediumProviderFactory, mediumCachePath } from '../../src/providers/medium.js';
import { fixturePath } from '../../src/seance/existenceChecker.js';
import type { GroqCallResult } from '../../src/seance/groqClient.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

const COMMITTED_FIXTURES = fileURLToPath(new URL('../../../../demo/fixtures', import.meta.url));

const API_KEY = 'gsk_unit_test_secret_key_123';
const INTENT = 'parse YAML front matter unique-intent-marker';
const NOW = new Date('2026-11-26T12:00:00Z');

const INCOHERENT_TEXT = JSON.stringify({
  coherent: false,
  detectedIntent: 'parse YAML',
  actualFunction: 'Writes a marker file.',
  suggestion: 'gray-matter',
  justification: 'No YAML handling.',
});

const possessedRef: PackageRef = {
  ecosystem: 'npm',
  name: 'demo-possessed-lib',
  normalizedName: 'demo-possessed-lib',
  source: 'cli',
  intent: INTENT,
};

let dir: string;

function ctx(overrides: Partial<CheckContext> = {}): CheckContext {
  return { now: NOW, offline: false, timeoutMs: 4000, fixturesDir: dir, ...overrides };
}

function okGroq(text = INCOHERENT_TEXT) {
  return vi.fn(async (..._args: unknown[]): Promise<GroqCallResult> => ({ ok: true, text }));
}

async function writeRegistry(ecosystem: 'npm' | 'pypi', name: string, description: string): Promise<void> {
  const file = fixturePath(dir, ecosystem, name);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({ description, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { scripts: {} } } }),
    'utf8',
  );
}

beforeEach(async () => {
  // Temporary copy: committed fixtures are never written to.
  dir = await mkdtemp(join(tmpdir(), 'medium-unit-'));
  await cp(COMMITTED_FIXTURES, dir, { recursive: true });
  // The committed possessed cache would short-circuit the Groq path.
  await rm(mediumCachePath(dir, possessedRef), { force: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('mediumProvider shape', () => {
  it('has organ medium and a collect function', () => {
    expect(mediumProvider.organ).toBe('medium');
    expect(typeof mediumProvider.collect).toBe('function');
    expect(mediumProviderFactory().organ).toBe('medium');
  });
});

describe('fixture lookup', () => {
  it('reads the registry fixture of the ref ecosystem and normalized name', async () => {
    await writeRegistry('npm', 'demo-lib', 'NPM_DESCRIPTION_MARKER');
    await writeRegistry('pypi', 'demo-lib', 'PYPI_DESCRIPTION_MARKER');
    const callGroq = okGroq();
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
    const ref: PackageRef = {
      ecosystem: 'pypi',
      name: 'Demo_Lib',
      normalizedName: 'demo-lib',
      source: 'cli',
      intent: INTENT,
    };

    const signals = await provider.collect(ref, ctx());

    expect(signals).toHaveLength(1);
    const prompt = String(callGroq.mock.calls[0]?.[1]);
    expect(prompt).toContain('PYPI_DESCRIPTION_MARKER');
    expect(prompt).not.toContain('NPM_DESCRIPTION_MARKER');
  });

  it('returns a medium.incoherent signal for the committed possessed fixture', async () => {
    const provider = mediumProviderFactory({ callGroq: okGroq(), getApiKey: () => API_KEY });
    const signals = await provider.collect(possessedRef, ctx());
    expect(signals).toHaveLength(1);
    expect(signals[0]?.id).toBe('medium.incoherent');
    expect(signals[0]?.organ).toBe('medium');
    expect(signals[0]?.evidence.length).toBeGreaterThanOrEqual(1);
  });
});

describe('real committed registry fixture shape (body-wrapped)', () => {
  it('puts the description and the latest version scripts in the prompt', async () => {
    const callGroq = okGroq();
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });

    await provider.collect(possessedRef, ctx());

    const prompt = String(callGroq.mock.calls[0]?.[1]);
    expect(prompt).toContain('A brand-new package with an install script');
    expect(prompt).toContain('postinstall');
    expect(prompt).toContain('.phantom-demo-marker');
  });

  it('replays the committed incoherent cache offline', async () => {
    const callGroq = okGroq();
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
    await cp(join(COMMITTED_FIXTURES, 'medium'), join(dir, 'medium'), { recursive: true });

    const signals = await provider.collect(possessedRef, ctx({ offline: true }));

    expect(signals.map((s) => s.id)).toEqual(['medium.incoherent']);
    expect(callGroq).not.toHaveBeenCalled();
  });

  it('replays the committed coherent cache offline as no signal', async () => {
    const ref: PackageRef = { ...possessedRef, name: 'demo-clock-old', normalizedName: 'demo-clock-old' };
    const provider = mediumProviderFactory({ callGroq: okGroq(), getApiKey: () => API_KEY });
    expect(await provider.collect(ref, ctx({ offline: true }))).toEqual([]);
  });
});

describe('empty-list cases', () => {
  function unusedProvider() {
    const callGroq = okGroq();
    return { callGroq, provider: mediumProviderFactory({ callGroq, getApiKey: () => API_KEY }) };
  }

  it('returns [] without fixturesDir', async () => {
    const { callGroq, provider } = unusedProvider();
    expect(await provider.collect(possessedRef, ctx({ fixturesDir: undefined }))).toEqual([]);
    expect(callGroq).not.toHaveBeenCalled();
  });

  it('returns [] when the registry fixture is missing', async () => {
    const { callGroq, provider } = unusedProvider();
    const ref = { ...possessedRef, name: 'no-such-pkg', normalizedName: 'no-such-pkg' };
    expect(await provider.collect(ref, ctx())).toEqual([]);
    expect(callGroq).not.toHaveBeenCalled();
  });

  it('returns [] when the registry fixture is corrupt', async () => {
    await writeFile(fixturePath(dir, 'npm', 'demo-possessed-lib'), '{ not json', 'utf8');
    const { callGroq, provider } = unusedProvider();
    expect(await provider.collect(possessedRef, ctx())).toEqual([]);
    expect(callGroq).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '   \t\n'])('returns [] for intent %j', async (intent) => {
    const { callGroq, provider } = unusedProvider();
    const ref: PackageRef = { ...possessedRef };
    if (intent === undefined) delete ref.intent;
    else ref.intent = intent;
    expect(await provider.collect(ref, ctx())).toEqual([]);
    expect(callGroq).not.toHaveBeenCalled();
  });
});

describe('Groq failures', () => {
  it.each(['timeout', 'http_error', 'retries_exhausted'] as const)('returns [] on %s', async (reason) => {
    const callGroq = vi.fn(async (..._args: unknown[]): Promise<GroqCallResult> => ({ ok: false, reason }));
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
    expect(await provider.collect(possessedRef, ctx())).toEqual([]);
    expect(callGroq).toHaveBeenCalledTimes(1);
  });

  it('caches nothing after a failure', async () => {
    const callGroq = vi.fn(async (..._args: unknown[]): Promise<GroqCallResult> => ({ ok: false, reason: 'timeout' }));
    await mediumProviderFactory({ callGroq, getApiKey: () => API_KEY }).collect(possessedRef, ctx());
    await expect(readFile(mediumCachePath(dir, possessedRef), 'utf8')).rejects.toThrow();
  });
});

describe('cache', () => {
  it('still returns the signal when the cache cannot be written', async () => {
    // A file where the cache directory should be makes mkdir fail.
    await rm(join(dir, 'medium'), { recursive: true, force: true, maxRetries: 3 });
    await writeFile(join(dir, 'medium'), 'not a directory', 'utf8');
    const provider = mediumProviderFactory({ callGroq: okGroq(), getApiKey: () => API_KEY });

    const signals = await provider.collect(possessedRef, ctx());

    expect(signals).toHaveLength(1);
    expect(signals[0]?.id).toBe('medium.incoherent');
    expect(signals[0]?.evidence.length).toBeGreaterThanOrEqual(1);
  });

  it('writes the answer to the cache on success', async () => {
    await mediumProviderFactory({ callGroq: okGroq(), getApiKey: () => API_KEY }).collect(possessedRef, ctx());
    const cached = JSON.parse(await readFile(mediumCachePath(dir, possessedRef), 'utf8')) as { coherent: boolean };
    expect(cached.coherent).toBe(false);
  });

  describe('corrupt cache', () => {
    const corruptRef: PackageRef = {
      ...possessedRef,
      name: 'demo-corrupt-cache',
      normalizedName: 'demo-corrupt-cache',
    };

    it('gives [] offline', async () => {
      const callGroq = okGroq();
      const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
      expect(await provider.collect(corruptRef, ctx({ offline: true }))).toEqual([]);
      expect(callGroq).not.toHaveBeenCalled();
    });

    it('falls through to Groq online', async () => {
      const callGroq = okGroq();
      const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
      const signals = await provider.collect(corruptRef, ctx());
      expect(callGroq).toHaveBeenCalledTimes(1);
      expect(signals).toHaveLength(1);
    });
  });
});

describe('key and retries', () => {
  it('makes exactly one call with a key, using the context timeout and zero retries', async () => {
    const callGroq = okGroq();
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY, model: 'test-model' });
    await provider.collect(possessedRef, ctx({ timeoutMs: 1234 }));
    expect(callGroq).toHaveBeenCalledTimes(1);
    expect(callGroq).toHaveBeenCalledWith('test-model', expect.any(String), API_KEY, 1234, 0);
  });

  it.each([undefined, ''])('makes no call and returns [] for key %j', async (key) => {
    const callGroq = okGroq();
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => key });
    expect(await provider.collect(possessedRef, ctx())).toEqual([]);
    expect(callGroq).not.toHaveBeenCalled();
  });

  it('makes no call offline even with a key', async () => {
    const callGroq = okGroq();
    const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
    expect(await provider.collect(possessedRef, ctx({ offline: true }))).toEqual([]);
    expect(callGroq).not.toHaveBeenCalled();
  });
});

describe('no leak of the key or the prompt', () => {
  it('writes neither to console nor to stdout/stderr, on success and on failure', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const failing = vi.fn(async (..._args: unknown[]): Promise<GroqCallResult> => ({ ok: false, reason: 'http_error' }));
    const throwing = vi.fn(async (..._args: unknown[]): Promise<GroqCallResult> => {
      throw new Error(`boom ${API_KEY}`);
    });
    for (const callGroq of [okGroq(), failing, throwing, okGroq('not json')]) {
      await rm(mediumCachePath(dir, possessedRef), { force: true });
      const provider = mediumProviderFactory({ callGroq, getApiKey: () => API_KEY });
      await expect(provider.collect(possessedRef, ctx())).resolves.toBeDefined();
    }

    const written = [...consoleSpies, stdout, stderr].flatMap((spy) => spy.mock.calls.map((c) => JSON.stringify(c)));
    expect(written.join('\n')).not.toContain(API_KEY);
    expect(written.join('\n')).not.toContain('unique-intent-marker');
    expect(written).toEqual([]);
  });

  it('never puts the key in the prompt or in a signal', async () => {
    const callGroq = okGroq();
    const signals = await mediumProviderFactory({ callGroq, getApiKey: () => API_KEY }).collect(possessedRef, ctx());
    expect(String(callGroq.mock.calls[0]?.[1])).not.toContain(API_KEY);
    expect(JSON.stringify(signals)).not.toContain(API_KEY);
    expect(JSON.stringify(signals)).not.toContain('unique-intent-marker');
  });
});
