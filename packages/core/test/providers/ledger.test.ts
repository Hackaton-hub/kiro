import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ledgerProviderFactory } from '../../src/providers/ledger.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

const fixturesDir = fileURLToPath(new URL('../../../../demo/fixtures', import.meta.url));
const ledgerFile = (name: string): string => `${fixturesDir}/ledger/${name}`;

const ctx: CheckContext = {
  now: new Date('2026-11-30T10:00:00.000Z'),
  offline: true,
  timeoutMs: 4000,
  fixturesDir,
};

const ref = (name: string): PackageRef => ({
  ecosystem: 'npm',
  name,
  normalizedName: name,
  source: 'cli',
});

// Fresh cache per provider so tests do not share state.
const provider = (file: string) =>
  ledgerProviderFactory({
    grimoirePath: ledgerFile(file),
    existence: { cache: new Map() },
  });

describe('ledgerProvider', () => {
  it('emits one signal when a listed name now exists', async () => {
    const signals = await provider('absent-then-published.json').collect(ref('demo-squatted-lib'), ctx);
    expect(signals).toHaveLength(1);
    const [s] = signals;
    expect(s?.id).toBe('ledger.absent_then_published');
    expect(s?.organ).toBe('ledger');
    expect(s?.evidence).toHaveLength(2);
    expect(s?.evidence[0]).toMatchObject({
      label: 'first absent',
      value: '2026-11-26T09:00:00.000Z',
      source: 'seance:2026-11-26',
      observedAt: '2026-11-30T10:00:00.000Z',
    });
    expect(s?.evidence[1]?.source).toContain('npm__demo-squatted-lib.json');
  });

  it('returns [] when the listed name is still absent', async () => {
    expect(await provider('still-absent.json').collect(ref('demo-ghost-lib'), ctx)).toEqual([]);
  });

  it('returns [] when the name is not in the Grimoire', async () => {
    expect(await provider('absent-then-published.json').collect(ref('left-pad'), ctx)).toEqual([]);
  });

  it('returns [] when the existence check is unverified', async () => {
    const noFixtures: CheckContext = { ...ctx, fixturesDir: undefined };
    expect(await provider('absent-then-published.json').collect(ref('demo-squatted-lib'), noFixtures)).toEqual([]);
  });

  it('returns [] when the Grimoire is missing', async () => {
    expect(await provider('nope.json').collect(ref('demo-squatted-lib'), ctx)).toEqual([]);
  });

  it('returns [] when the Grimoire file is invalid JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ledger-'));
    try {
      const bad = join(dir, 'bad.json');
      await writeFile(bad, '{ "entries": [', 'utf8');
      const p = ledgerProviderFactory({ grimoirePath: bad, existence: { cache: new Map() } });
      expect(await p.collect(ref('demo-squatted-lib'), ctx)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('has organ "ledger"', () => {
    expect(provider('still-absent.json').organ).toBe('ledger');
  });

  describe('online mode (injected fetch, no real network)', () => {
    const online: CheckContext = { ...ctx, offline: false, fixturesDir: undefined };
    const withFetch = (file: string, fetchImpl: typeof fetch) =>
      ledgerProviderFactory({
        grimoirePath: ledgerFile(file),
        existence: { fetchImpl, cache: new Map() },
      });

    it('emits the signal with a registry URL source when the registry answers 200', async () => {
      const fetchImpl = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof fetch;
      const signals = await withFetch('absent-then-published.json', fetchImpl).collect(
        ref('demo-squatted-lib'),
        online,
      );
      expect(signals).toHaveLength(1);
      expect(signals[0]?.id).toBe('ledger.absent_then_published');
      expect(signals[0]?.evidence[1]?.source).toBe('https://registry.npmjs.org/demo-squatted-lib');
    });

    it('returns [] when the registry answers 404', async () => {
      const fetchImpl = vi.fn(async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
      expect(await withFetch('still-absent.json', fetchImpl).collect(ref('demo-ghost-lib'), online)).toEqual([]);
    });

    it('returns [] when fetch throws', async () => {
      const fetchImpl = vi.fn(async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch;
      expect(
        await withFetch('absent-then-published.json', fetchImpl).collect(ref('demo-squatted-lib'), online),
      ).toEqual([]);
    });

    it('returns [] when the registry answers 500', async () => {
      const fetchImpl = vi.fn(async () => new Response(null, { status: 500 })) as unknown as typeof fetch;
      expect(
        await withFetch('absent-then-published.json', fetchImpl).collect(ref('demo-squatted-lib'), online),
      ).toEqual([]);
    });

    it('returns [] when the request times out', async () => {
      const fetchImpl = vi.fn(
        (_url: unknown, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ) as unknown as typeof fetch;
      const quick: CheckContext = { ...online, timeoutMs: 20 };
      expect(
        await withFetch('absent-then-published.json', fetchImpl).collect(ref('demo-squatted-lib'), quick),
      ).toEqual([]);
    });
  });

  it('makes no outgoing call when offline', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof fetch;
    const p = ledgerProviderFactory({
      grimoirePath: ledgerFile('absent-then-published.json'),
      existence: { fetchImpl, cache: new Map() },
    });
    const signals = await p.collect(ref('demo-squatted-lib'), ctx);
    expect(signals).toHaveLength(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
