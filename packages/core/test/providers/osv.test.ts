import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createOsvProvider } from '../../src/providers/osv.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../demo/fixtures');
const OSV_URL = 'https://api.osv.dev/v1/query';

function ref(ecosystem: Ecosystem, name: string, version?: string): PackageRef {
  return {
    ecosystem,
    name,
    normalizedName: name,
    ...(version === undefined ? {} : { version }),
    source: 'cli',
  };
}

const onlineCtx: CheckContext = { now: NOW, offline: false, timeoutMs: 1000 };
const offlineCtx: CheckContext = { now: NOW, offline: true, timeoutMs: 1000, fixturesDir: FIXTURES };

interface Captured {
  url: string;
  method: string | undefined;
  body: { package: { name: string; ecosystem: string }; version?: string };
}

async function capture(r: PackageRef): Promise<Captured[]> {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: JSON.parse(String(init?.body ?? '{}')) as Captured['body'],
    });
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;
  await createOsvProvider({ fetchImpl }).collect(r, onlineCtx);
  return calls;
}

describe('osvProvider (online query body)', () => {
  it.each(['==2.31', '===2.31', '2.31'])('sends bare version 2.31 for PyPI input %s', async (version) => {
    const calls = await capture(ref('pypi', 'requests', version));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OSV_URL);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toEqual({ package: { name: 'requests', ecosystem: 'PyPI' }, version: '2.31' });
  });

  it('sends package.ecosystem exactly "PyPI" (not "pypi") in the request body', async () => {
    let rawBody: unknown;
    const fetchImpl = (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      rawBody = init?.body;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    await createOsvProvider({ fetchImpl }).collect(ref('pypi', 'requests', '2.31'), onlineCtx);
    expect(typeof rawBody).toBe('string');
    const parsed = JSON.parse(rawBody as string) as { package: { ecosystem: string } };
    expect(parsed.package.ecosystem).toBe('PyPI');
    expect(parsed.package.ecosystem).not.toBe('pypi');
  });

  it.each([
    ['pypi', '>=2.0'],
    ['npm', '^1.2.0'],
    ['npm', undefined],
    ['pypi', undefined],
  ] as const)('omits the version key for %s range/no version (%s)', async (eco, version) => {
    const calls = await capture(ref(eco, 'some-pkg', version));
    expect(calls).toHaveLength(1);
    expect(Object.prototype.hasOwnProperty.call(calls[0]?.body, 'version')).toBe(false);
  });
});

describe('osvProvider (offline, demo fixtures)', () => {
  const provider = createOsvProvider({
    fetchImpl: (async () => {
      throw new Error('network must not be used offline');
    }) as typeof fetch,
  });

  it('emits a decisive osv.malware signal for demo-malware-lib', async () => {
    const signals = await provider.collect(ref('npm', 'demo-malware-lib'), offlineCtx);
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: 'osv.malware', organ: 'osv', strength: 'decisive' });
    expect(signals[0]?.evidence[0]?.source).toBe('fixtures:osv/npm__demo-malware-lib.json');
  });

  it('emits a strong osv.vulnerability signal for demo-vulnerable-lib', async () => {
    const signals = await provider.collect(ref('npm', 'demo-vulnerable-lib'), offlineCtx);
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: 'osv.vulnerability', organ: 'osv', strength: 'strong' });
    expect(signals[0]?.evidence[0]?.source).toBe('fixtures:osv/npm__demo-vulnerable-lib.json');
  });

  it('puts the MAL advisory id in the osv.malware evidence, stamped with the fixed ctx.now', async () => {
    const signals = await provider.collect(ref('npm', 'demo-malware-lib'), offlineCtx);
    expect(signals[0]?.evidence[0]).toMatchObject({
      label: 'malware advisory',
      value: 'MAL-2026-0001',
      observedAt: NOW.toISOString(),
    });
  });

  it('puts the GHSA id in the osv.vulnerability evidence, stamped with the fixed ctx.now', async () => {
    const signals = await provider.collect(ref('npm', 'demo-vulnerable-lib'), offlineCtx);
    expect(signals[0]?.evidence[0]).toMatchObject({
      label: 'vulnerability advisory',
      value: 'GHSA-demo-0000-0001',
      observedAt: NOW.toISOString(),
    });
  });

  it('returns [] for demo-healthy-lib (no OSV fixture) without calling fetch', async () => {
    let fetchCalls = 0;
    const countingProvider = createOsvProvider({
      fetchImpl: (async () => {
        fetchCalls += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    const signals = await countingProvider.collect(ref('npm', 'demo-healthy-lib'), offlineCtx);
    expect(signals).toEqual([]);
    expect(fetchCalls).toBe(0);
  });
});

// Bug condition exploration: with no exact version, the OSV query must carry the registry's
// resolved version. On unfixed code the body has no `version`, so OSV answers for every
// release and an old advisory is reported against the current one.
describe('osvProvider (bug condition: latest version resolution)', () => {
  interface OsvBody {
    package: { name: string; ecosystem: string };
    version?: string;
  }

  const REGISTRY_URLS: Record<string, string> = {
    'https://registry.npmjs.org/axios': JSON.stringify({
      'dist-tags': { latest: '1.7.9', next: '2.0.0-beta.1' },
    }),
    'https://pypi.org/pypi/requests/json': JSON.stringify({ info: { version: '2.31.0' } }),
  };

  async function run(r: PackageRef): Promise<{ osvBodies: OsvBody[]; signalIds: string[] }> {
    const osvBodies: OsvBody[] = [];
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      if (url === OSV_URL) {
        const body = JSON.parse(String(init?.body ?? '{}')) as OsvBody;
        osvBodies.push(body);
        const payload = body.version === undefined ? { vulns: [{ id: 'MAL-2026-2307' }] } : {};
        return new Response(JSON.stringify(payload), { status: 200 });
      }
      const registryBody = REGISTRY_URLS[url];
      if (registryBody !== undefined) return new Response(registryBody, { status: 200 });
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    const signals = await createOsvProvider({ fetchImpl }).collect(r, onlineCtx);
    return { osvBodies, signalIds: signals.map((s) => s.id) };
  }

  it('Case A: axios (npm, no version) is queried with registry latest and emits no signal', async () => {
    const { osvBodies, signalIds } = await run(ref('npm', 'axios'));
    expect(osvBodies).toEqual([{ package: { name: 'axios', ecosystem: 'npm' }, version: '1.7.9' }]);
    expect(signalIds).toEqual([]);
  });

  it('Case B: axios@next is queried with dist-tags.next', async () => {
    const { osvBodies } = await run(ref('npm', 'axios', 'next'));
    expect(osvBodies).toEqual([{ package: { name: 'axios', ecosystem: 'npm' }, version: '2.0.0-beta.1' }]);
  });

  it('Case C: PyPI requests (no version) is queried with info.version', async () => {
    const { osvBodies } = await run(ref('pypi', 'requests'));
    expect(osvBodies).toEqual([{ package: { name: 'requests', ecosystem: 'PyPI' }, version: '2.31.0' }]);
  });

  it('Case D: npm range ^1.2.0 is queried with the registry latest', async () => {
    const { osvBodies } = await run(ref('npm', 'axios', '^1.2.0'));
    expect(osvBodies).toEqual([{ package: { name: 'axios', ecosystem: 'npm' }, version: '1.7.9' }]);
  });
});
