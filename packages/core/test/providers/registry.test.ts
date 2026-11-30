import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createRegistryProvider } from '../../src/providers/registry.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

const NOW = new Date('2026-11-30T10:00:00.000Z');
const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../demo/fixtures');

function ref(ecosystem: Ecosystem, name: string, version?: string): PackageRef {
  return { ecosystem, name, normalizedName: name, ...(version ? { version } : {}), source: 'cli' };
}

const onlineCtx: CheckContext = { now: NOW, offline: false, timeoutMs: 1000 };
const offlineCtx: CheckContext = { now: NOW, offline: true, timeoutMs: 1000, fixturesDir: FIXTURES };

type Route = { status: number; body: unknown } | 'reject';

// Fake fetch driven by a URL -> response table. Unknown URLs answer 404.
function fakeFetch(routes: Record<string, Route>): { fetchImpl: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    urls.push(url);
    const route = routes[url] ?? { status: 404, body: { error: 'Not found' } };
    if (route === 'reject') throw new Error('network down');
    return new Response(JSON.stringify(route.body), { status: route.status });
  }) as typeof fetch;
  return { fetchImpl, urls };
}

const OLD = '2020-01-01T00:00:00.000Z';
const npmBody = { versions: { '1.0.0': {} }, time: { created: OLD } };

describe('registryProvider (online, fake fetch)', () => {
  it('returns a decisive registry.not_found on 404', async () => {
    const { fetchImpl } = fakeFetch({});
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('npm', 'ghost-pkg'), onlineCtx);
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: 'registry.not_found', organ: 'registry', strength: 'decisive' });
    expect(signals[0]?.evidence.length).toBeGreaterThan(0);
  });

  it('uses the npm registry and downloads URLs', async () => {
    const { fetchImpl, urls } = fakeFetch({
      'https://registry.npmjs.org/left-pad': { status: 200, body: npmBody },
      'https://api.npmjs.org/downloads/point/last-week/left-pad': { status: 200, body: { downloads: 5000 } },
    });
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('npm', 'left-pad'), onlineCtx);
    expect(signals).toEqual([]);
    expect(urls).toEqual([
      'https://registry.npmjs.org/left-pad',
      'https://api.npmjs.org/downloads/point/last-week/left-pad',
    ]);
  });

  it('encodes the slash of a scoped npm name as %2F in both URLs', async () => {
    const { fetchImpl, urls } = fakeFetch({
      'https://registry.npmjs.org/@types%2Fnode': { status: 200, body: npmBody },
      'https://api.npmjs.org/downloads/point/last-week/@types%2Fnode': { status: 200, body: { downloads: 9e6 } },
    });
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('npm', '@types/node'), onlineCtx);
    expect(signals).toEqual([]);
    expect(urls).toEqual([
      'https://registry.npmjs.org/@types%2Fnode',
      'https://api.npmjs.org/downloads/point/last-week/@types%2Fnode',
    ]);
  });

  it('uses pypi.org/pypi/<name>/json and makes no downloads call for PyPI', async () => {
    const { fetchImpl, urls } = fakeFetch({
      'https://pypi.org/pypi/requests/json': {
        status: 200,
        body: { releases: { '2.31.0': [{ upload_time_iso_8601: OLD }] } },
      },
    });
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('pypi', 'requests'), onlineCtx);
    expect(signals).toEqual([]);
    expect(urls).toEqual(['https://pypi.org/pypi/requests/json']);
  });

  it.each([
    ['downloads call rejects', 'reject' as const],
    ['downloads call answers 500', { status: 500, body: {} }],
  ])('drops only low_downloads when the %s', async (_label, dlRoute) => {
    const { fetchImpl } = fakeFetch({
      'https://registry.npmjs.org/pkg': {
        status: 200,
        body: { versions: { '1.0.0': {} }, time: { created: '2026-11-25T00:00:00.000Z' } },
      },
      'https://api.npmjs.org/downloads/point/last-week/pkg': dlRoute,
    });
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('npm', 'pkg', '9.9.9'), onlineCtx);
    const ids = signals.map((s) => s.id).sort();
    expect(ids).toEqual(['registry.version_missing', 'registry.young']);
  });

  it('emits low_downloads when the downloads figure is below 100', async () => {
    const { fetchImpl } = fakeFetch({
      'https://registry.npmjs.org/pkg': { status: 200, body: npmBody },
      'https://api.npmjs.org/downloads/point/last-week/pkg': { status: 200, body: { downloads: 99 } },
    });
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('npm', 'pkg'), onlineCtx);
    expect(signals.map((s) => s.id)).toEqual(['registry.low_downloads']);
  });

  it('returns net.unreachable, never not_found, when the registry call rejects', async () => {
    const { fetchImpl } = fakeFetch({ 'https://registry.npmjs.org/pkg': 'reject' });
    const signals = await createRegistryProvider({ fetchImpl }).collect(ref('npm', 'pkg'), onlineCtx);
    expect(signals.map((s) => s.id)).toEqual(['net.unreachable']);
  });
});

describe('registryProvider (offline, demo fixtures)', () => {
  const provider = createRegistryProvider({
    fetchImpl: (async () => {
      throw new Error('network must not be used offline');
    }) as typeof fetch,
  });

  it.each([
    ['npm', 'demo-healthy-lib'],
    ['npm', 'demo-malware-lib'],
    ['npm', 'demo-vulnerable-lib'],
    ['pypi', 'demo-healthy-py'],
  ] as const)('%s %s gives no registry signal', async (eco, name) => {
    expect(await provider.collect(ref(eco, name), offlineCtx)).toEqual([]);
  });

  it('pypi demo-ghost-py gives a decisive registry.not_found', async () => {
    const signals = await provider.collect(ref('pypi', 'demo-ghost-py'), offlineCtx);
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: 'registry.not_found', strength: 'decisive' });
    expect(signals[0]?.evidence[0]?.source).toBe('fixtures:registry/pypi__demo-ghost-py.json');
  });

  it('npm demo-ghost-lib gives registry.not_found', async () => {
    const signals = await provider.collect(ref('npm', 'demo-ghost-lib'), offlineCtx);
    expect(signals.map((s) => s.id)).toEqual(['registry.not_found']);
  });

  it('npm demo-possessed-lib gives exactly weak low_downloads and young', async () => {
    const ctx: CheckContext = { ...offlineCtx, now: new Date('2026-11-30T00:00:00Z') };
    const signals = await provider.collect(ref('npm', 'demo-possessed-lib'), ctx);
    expect(signals.map((s) => s.id).sort()).toEqual(['registry.low_downloads', 'registry.young']);
    for (const s of signals) {
      expect(s.strength).toBe('weak');
      expect(s.evidence.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('a missing fixture gives net.unreachable', async () => {
    const signals = await provider.collect(ref('npm', 'no-such-fixture'), offlineCtx);
    expect(signals.map((s) => s.id)).toEqual(['net.unreachable']);
  });
});
