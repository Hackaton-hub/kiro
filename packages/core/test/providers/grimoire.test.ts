import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { grimoireProviderFactory } from '../../src/providers/grimoire.js';
import type { CheckContext, PackageRef } from '../../src/types.js';

const fixturesDir = fileURLToPath(new URL('../../../../demo/fixtures', import.meta.url));
const grimoireFile = (name: string): string => `${fixturesDir}/grimoire/${name}`;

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

describe('grimoireProvider', () => {
  it('emits grimoire.known_ghost with sourced evidence on a match', async () => {
    const provider = grimoireProviderFactory({ path: grimoireFile('known-ghost.json') });
    const signals = await provider.collect(ref('demo-ghost-lib'), ctx);

    expect(signals).toHaveLength(1);
    const [s] = signals;
    expect(s?.id).toBe('grimoire.known_ghost');
    expect(s?.organ).toBe('grimoire');
    expect(s?.strength).toBe('strong');
    expect(s?.evidence.length).toBeGreaterThanOrEqual(1);
    expect(s?.evidence[0]).toMatchObject({
      label: 'invented by',
      value: '3/3 models',
      source: 'seance:2026-11-29',
      observedAt: ctx.now.toISOString(),
    });
  });

  it('returns no signal for a name that is not listed', async () => {
    const provider = grimoireProviderFactory({ path: grimoireFile('known-ghost.json') });
    expect(await provider.collect(ref('left-pad'), ctx)).toEqual([]);
  });

  it('returns no signal when the Grimoire has no entries', async () => {
    const provider = grimoireProviderFactory({ path: grimoireFile('missing-grimoire.json') });
    expect(await provider.collect(ref('demo-ghost-lib'), ctx)).toEqual([]);
  });

  it('returns no signal and does not throw when the file does not exist', async () => {
    const provider = grimoireProviderFactory({ path: grimoireFile('does-not-exist.json') });
    expect(await provider.collect(ref('demo-ghost-lib'), ctx)).toEqual([]);
  });

  it('returns no signal and does not throw on a corrupted file', async () => {
    const provider = grimoireProviderFactory({ path: grimoireFile('corrupted.json') });
    expect(await provider.collect(ref('demo-ghost-lib'), ctx)).toEqual([]);
  });

  it('works offline from the local file only', async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => {
      calls += 1;
      return Promise.reject(new Error('network is forbidden in tests'));
    }) as typeof fetch;
    try {
      const provider = grimoireProviderFactory({ path: grimoireFile('known-ghost.json') });
      const signals = await provider.collect(ref('demo-ghost-lib'), { ...ctx, offline: true });
      expect(signals).toHaveLength(1);
      expect(calls).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });
});
