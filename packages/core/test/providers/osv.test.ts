import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildQuery,
  createOsvProvider,
  remainingMs,
  resolveLatestVersion,
  tryResolve,
} from '../../src/providers/osv.js';
import { HTTP_USER_AGENT } from '../../src/providers/http.js';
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
  ] as const)(
    'omits the version key for %s range/no version (%s) when the registry fails',
    async (eco, version) => {
      const urls: string[] = [];
      const osvBodies: Captured['body'][] = [];
      // Registry lookup is rejected, so the provider must fall back to a versionless OSV query.
      const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = String(input);
        urls.push(url);
        if (url !== OSV_URL) throw new Error('registry unreachable');
        osvBodies.push(JSON.parse(String(init?.body ?? '{}')) as Captured['body']);
        return new Response(JSON.stringify({}), { status: 200 });
      }) as typeof fetch;
      await createOsvProvider({ fetchImpl }).collect(ref(eco, 'some-pkg', version), onlineCtx);
      // One registry call (failed) plus one OSV call.
      expect(urls).toHaveLength(2);
      expect(osvBodies).toHaveLength(1);
      expect(Object.prototype.hasOwnProperty.call(osvBodies[0], 'version')).toBe(false);
    },
  );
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

describe('osvProvider (Property 3 examples: registry failure falls back)', () => {
  const failures: Array<[string, (url: string) => Response | Promise<Response>]> = [
    ['404', () => new Response('{"error":"Not found"}', { status: 404 })],
    ['500', () => new Response('boom', { status: 500 })],
    [
      'abort error',
      () => {
        throw new DOMException('The operation was aborted.', 'AbortError');
      },
    ],
    ['non-JSON body', () => new Response('<html>oops</html>', { status: 200 })],
  ];

  it.each(failures)('Property 3: registry %s gives an unversioned OSV query and the usual mapping', async (_name, registry) => {
    const osvBodies: string[] = [];
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input) === OSV_URL) {
        osvBodies.push(String(init?.body ?? ''));
        return new Response(JSON.stringify({ vulns: [{ id: 'MAL-2026-1' }, { id: 'GHSA-aaaa-bbbb' }] }), { status: 200 });
      }
      return registry(String(input));
    }) as typeof fetch;

    const signals = await createOsvProvider({ fetchImpl }).collect(ref('npm', 'axios'), onlineCtx);

    expect(osvBodies.length).toBe(1);
    expect('version' in (JSON.parse(osvBodies[0] as string) as object)).toBe(false);
    expect(signals.map((s) => s.id).sort()).toEqual(['osv.malware', 'osv.vulnerability']);
  });
});

describe('resolveLatestVersion', () => {
  const npmBody = { 'dist-tags': { latest: '1.7.9', next: '2.0.0-beta.1', empty: '' } };

  it('returns npm latest when there is no version', () => {
    expect(resolveLatestVersion('npm', {}, npmBody)).toBe('1.7.9');
  });
  it('returns the dist-tag when the ref version is a tag', () => {
    expect(resolveLatestVersion('npm', { version: 'next' }, npmBody)).toBe('2.0.0-beta.1');
  });
  it('falls back to latest for an unknown tag, an empty tag or a range', () => {
    expect(resolveLatestVersion('npm', { version: 'nosuchtag' }, npmBody)).toBe('1.7.9');
    expect(resolveLatestVersion('npm', { version: 'empty' }, npmBody)).toBe('1.7.9');
    expect(resolveLatestVersion('npm', { version: '^1.2.0' }, npmBody)).toBe('1.7.9');
  });
  it('does not read inherited keys as tags', () => {
    expect(resolveLatestVersion('npm', { version: 'constructor' }, npmBody)).toBe('1.7.9');
  });
  it('treats an empty or wrong-typed ref version as no tag and uses latest', () => {
    expect(resolveLatestVersion('npm', { version: '' }, npmBody)).toBe('1.7.9');
    expect(resolveLatestVersion('npm', { version: 5 as unknown as string }, npmBody)).toBe('1.7.9');
    expect(resolveLatestVersion('npm', { version: null as unknown as string }, npmBody)).toBe('1.7.9');
  });
  it('returns undefined when dist-tags or info have the wrong type', () => {
    expect(resolveLatestVersion('npm', {}, { 'dist-tags': ['1.0.0'] })).toBeUndefined();
    expect(resolveLatestVersion('npm', {}, { 'dist-tags': 'latest' })).toBeUndefined();
    expect(resolveLatestVersion('pypi', {}, { info: ['2.0'] })).toBeUndefined();
    expect(resolveLatestVersion('pypi', {}, { info: '2.0' })).toBeUndefined();
  });
  it('returns info.version for PyPI', () => {
    expect(resolveLatestVersion('pypi', { version: 'next' }, { info: { version: '2.31.0' } })).toBe('2.31.0');
  });
  it.each([null, undefined, [], 'x', 3, {}, { 'dist-tags': null }, { 'dist-tags': { latest: '' } }, { 'dist-tags': { latest: 1 } }])(
    'returns undefined for unusable npm body %j',
    (body) => {
      expect(resolveLatestVersion('npm', {}, body)).toBeUndefined();
    },
  );
  it.each([null, {}, { info: null }, { info: { version: '' } }, { info: { version: 2 } }])(
    'returns undefined for unusable PyPI body %j',
    (body) => {
      expect(resolveLatestVersion('pypi', {}, body)).toBeUndefined();
    },
  );
});

describe('remainingMs', () => {
  it('returns the time left, and 0 when the deadline has passed', () => {
    expect(remainingMs(1500, 1000)).toBe(500);
    expect(remainingMs(1000, 1000)).toBe(0);
    expect(remainingMs(1000, 1500)).toBe(0);
  });
});

describe('registry URL (via tryResolve)', () => {
  it.each([
    [ref('npm', 'axios'), 'https://registry.npmjs.org/axios'],
    [ref('npm', '@scope/pkg'), 'https://registry.npmjs.org/@scope%2Fpkg'],
    [ref('pypi', 'requests'), 'https://pypi.org/pypi/requests/json'],
    [ref('pypi', 'my-pkg'), 'https://pypi.org/pypi/my-pkg/json'],
  ])('builds the registry URL from the normalized name (%#)', async (r, url) => {
    const urls: string[] = [];
    const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
      urls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    await tryResolve(r, onlineCtx, fetchImpl, Date.now() + 1000);
    expect(urls).toEqual([url]);
  });
});

describe('buildQuery', () => {
  const parse = (s: string): { version?: string } => JSON.parse(s) as { version?: string };

  it('prefers the exact version over the resolved one', () => {
    expect(parse(buildQuery(ref('npm', 'axios', '1.6.0'), '1.7.9')).version).toBe('1.6.0');
  });

  it('uses the resolved version when there is no exact one', () => {
    expect(parse(buildQuery(ref('npm', 'axios', '^1.2.0'), '1.7.9')).version).toBe('1.7.9');
    expect(parse(buildQuery(ref('pypi', 'requests'), '2.31.0')).version).toBe('2.31.0');
  });

  it('omits the version key when both are absent or empty', () => {
    expect('version' in parse(buildQuery(ref('npm', 'axios')))).toBe(false);
    expect('version' in parse(buildQuery(ref('npm', 'axios'), ''))).toBe(false);
  });
});

describe('tryResolve', () => {
  const r = ref('npm', 'axios');
  const json = (status: number, body: unknown): typeof fetch =>
    (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

  it('returns the latest version on a 200 response', async () => {
    const v = await tryResolve(r, onlineCtx, json(200, { 'dist-tags': { latest: '1.7.9' } }), Date.now() + 1000);
    expect(v).toBe('1.7.9');
  });

  it('returns undefined on a non-200 status', async () => {
    expect(await tryResolve(r, onlineCtx, json(404, {}), Date.now() + 1000)).toBeUndefined();
  });

  it('returns undefined without fetching when the budget is spent', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response('{}');
    }) as typeof fetch;
    expect(await tryResolve(r, onlineCtx, fetchImpl, Date.now() - 1)).toBeUndefined();
    expect(calls).toBe(0);
  });

  it('never throws when fetch rejects', async () => {
    const fetchImpl = (async () => {
      throw new Error('boom');
    }) as typeof fetch;
    expect(await tryResolve(r, onlineCtx, fetchImpl, Date.now() + 1000)).toBeUndefined();
  });
});

describe('osvProvider (online flow, regression and headers)', () => {
  const REGISTRY_URL = 'https://registry.npmjs.org/axios';

  interface Call {
    url: string;
    method: string | undefined;
    headers: Record<string, string>;
    body?: { package: { name: string; ecosystem: string }; version?: string };
  }

  // Routing fake: registry GET answers with latest 1.7.9, OSV POST answers with `osvPayload`.
  function route(osvPayload: unknown): { fetchImpl: typeof fetch; calls: Call[] } {
    const calls: Call[] = [];
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method,
        headers: { ...(init?.headers as Record<string, string> | undefined) },
        ...(init?.body === undefined ? {} : { body: JSON.parse(String(init.body)) as Call['body'] }),
      });
      if (url === OSV_URL) return new Response(JSON.stringify(osvPayload), { status: 200 });
      if (url === REGISTRY_URL) {
        return new Response(JSON.stringify({ 'dist-tags': { latest: '1.7.9' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    return { fetchImpl, calls };
  }

  it('axios regression: OSV returns no advisories for the latest release, so no signal', async () => {
    const { fetchImpl } = route({ vulns: [] });
    const signals = await createOsvProvider({ fetchImpl }).collect(ref('npm', 'axios'), onlineCtx);
    expect(signals).toEqual([]);
  });

  it('sends the User-Agent set by createSession on both the registry and the OSV request', async () => {
    const { fetchImpl, calls } = route({});
    await createOsvProvider({ fetchImpl }).collect(ref('npm', 'axios'), onlineCtx);
    expect(calls.map((c) => c.url)).toEqual([REGISTRY_URL, OSV_URL]);
    for (const call of calls) {
      expect(call.headers['User-Agent']).toBe(HTTP_USER_AGENT);
    }
  });

  it('full flow: registry GET, then OSV POST with the resolved version, and the mapped signal', async () => {
    const { fetchImpl, calls } = route({ vulns: [{ id: 'MAL-2026-9999' }] });
    const signals = await createOsvProvider({ fetchImpl }).collect(ref('npm', 'axios'), onlineCtx);

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ url: REGISTRY_URL, method: 'GET' });
    expect(calls[1]).toMatchObject({ url: OSV_URL, method: 'POST' });
    expect(calls[1]?.body).toEqual({ package: { name: 'axios', ecosystem: 'npm' }, version: '1.7.9' });

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ id: 'osv.malware', organ: 'osv', strength: 'decisive' });
    expect(signals[0]?.evidence.length).toBeGreaterThanOrEqual(1);
    expect(signals[0]?.evidence[0]?.value).toBe('MAL-2026-9999');
  });
});
