import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createOsvProvider, osvFixturePath, remainingMs, resolveLatestVersion } from '../../src/providers/osv.js';
import { isExactVersion } from '../../src/providers/registry.js';
import type { CheckContext, Ecosystem, PackageRef } from '../../src/types.js';

// Feature: s2-registries. Property tests use the factory with an injected fake fetch only.
const NUM_RUNS = 100;
const NOW = new Date('2026-11-30T10:00:00.000Z');

const nameArb = fc.oneof(
  fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/),
  fc.tuple(fc.stringMatching(/^[a-z]{1,6}$/), fc.stringMatching(/^[a-z]{1,6}$/)).map(([s, n]) => `@${s}/${n}`),
);
const versionArb = fc.option(
  fc.oneof(
    fc.constantFrom('1.0.0', '2.31', '==2.31', '===1.0.0', '^1.2.3', '>=1', '~=1.4', 'latest', ''),
    fc.string({ maxLength: 12 }),
  ),
  { nil: undefined },
);
const refArb: fc.Arbitrary<PackageRef> = fc
  .record({
    ecosystem: fc.constantFrom<Ecosystem>('npm', 'pypi'),
    name: nameArb,
    version: versionArb,
  })
  .map(({ ecosystem, name, version }) => ({
    ecosystem,
    name,
    normalizedName: name,
    ...(version === undefined ? {} : { version }),
    source: 'cli' as const,
  }));

type FakeBehavior =
  | { kind: 'json'; status: number; body: unknown }
  | { kind: 'text'; status: number; text: string }
  | { kind: 'reject' };

const behaviorArb: fc.Arbitrary<FakeBehavior> = fc.oneof(
  fc.record({ kind: fc.constant('json' as const), status: fc.integer({ min: 100, max: 599 }), body: fc.jsonValue() }),
  fc.record({ kind: fc.constant('text' as const), status: fc.integer({ min: 200, max: 599 }), text: fc.string() }),
  fc.constant({ kind: 'reject' as const }),
);

function fakeFetchFrom(behavior: FakeBehavior): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    calls.push(String(input));
    if (behavior.kind === 'reject') throw new Error('network down');
    if (behavior.kind === 'text') return new Response(behavior.text, { status: behavior.status });
    return new Response(JSON.stringify(behavior.body), { status: behavior.status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const advisoryIdArb = fc.oneof(
  fc.stringMatching(/^MAL-[0-9]{4}-[0-9]{1,5}$/),
  fc.stringMatching(/^(GHSA|CVE|PYSEC)-[0-9a-z-]{3,12}$/),
);
const vulnsArb = fc.array(advisoryIdArb, { maxLength: 6 });
const osvBody = (ids: string[]): unknown => ({ vulns: ids.map((id) => ({ id })) });
const jsonFetch = (body: unknown): { fetchImpl: typeof fetch; calls: string[] } =>
  fakeFetchFrom({ kind: 'json', status: 200, body });

async function withFixtureDir<T>(
  ref: PackageRef,
  content: string | undefined,
  run: (dir: string, file: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'osv-prop-'));
  try {
    const file = osvFixturePath(dir, ref);
    if (content !== undefined) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    return await run(dir, file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('osvProvider properties', () => {
  // Feature: s2-registries, Property 1: Never throws, always returns an array
  it('Property 1: never throws and always returns an array', async () => {
    // **Validates: Requirements 4.6**
    await fc.assert(
      fc.asyncProperty(
        refArb,
        behaviorArb,
        fc.boolean(),
        fc.option(fc.string(), { nil: undefined }),
        async (ref, behavior, offline, dir) => {
          const { fetchImpl } = fakeFetchFrom(behavior);
          const provider = createOsvProvider({ fetchImpl });
          const ctx: CheckContext = {
            now: NOW,
            offline,
            timeoutMs: 50,
            ...(dir === undefined ? {} : { fixturesDir: dir }),
          };
          const result = await provider.collect(ref, ctx);
          expect(Array.isArray(result)).toBe(true);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 2: Failures return an empty array
  it('Property 2: failures return an empty array', async () => {
    // **Validates: Requirements 4.5, 7.5, 7.6**
    const onlineFailureArb: fc.Arbitrary<FakeBehavior> = fc.oneof(
      fc.constant({ kind: 'reject' as const }),
      fc.record({
        kind: fc.constant('json' as const),
        status: fc.integer({ min: 100, max: 599 }).filter((s) => s !== 200),
        body: fc.jsonValue(),
      }),
      fc.record({
        kind: fc.constant('text' as const),
        status: fc.constant(200),
        text: fc.constantFrom('', 'not json', '<html>', '{"vulns":'),
      }),
    );
    await fc.assert(
      fc.asyncProperty(refArb, onlineFailureArb, async (ref, behavior) => {
        const { fetchImpl } = fakeFetchFrom(behavior);
        const result = await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 50 });
        expect(result).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );

    type OfflineFailure = 'no-dir' | 'missing' | 'corrupt' | 'non-200';
    const offlineFailureArb = fc.constantFrom<OfflineFailure>('no-dir', 'missing', 'corrupt', 'non-200');
    await fc.assert(
      fc.asyncProperty(refArb, offlineFailureArb, async (ref, failure) => {
        const { fetchImpl } = fakeFetchFrom({ kind: 'reject' });
        const provider = createOsvProvider({ fetchImpl });
        if (failure === 'no-dir') {
          expect(await provider.collect(ref, { now: NOW, offline: true, timeoutMs: 50 })).toEqual([]);
          return;
        }
        const dir = await mkdtemp(path.join(os.tmpdir(), 'osv-p2-'));
        try {
          if (failure !== 'missing') {
            const file = osvFixturePath(dir, ref);
            await mkdir(path.dirname(file), { recursive: true });
            const content =
              failure === 'corrupt'
                ? '{ not json'
                : JSON.stringify({ status: 500, body: { vulns: [{ id: 'MAL-1' }] } });
            await writeFile(file, content);
          }
          const result = await provider.collect(ref, { now: NOW, offline: true, timeoutMs: 50, fixturesDir: dir });
          expect(result).toEqual([]);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 3: Every signal has Evidence
  it('Property 3: every signal has Evidence with observedAt and a non-empty source', async () => {
    // **Validates: Requirements 5.2, 5.3, 5.4**
    const check = (signals: Awaited<ReturnType<ReturnType<typeof createOsvProvider>['collect']>>): void => {
      for (const s of signals) {
        expect(s.evidence.length).toBeGreaterThanOrEqual(1);
        for (const e of s.evidence) {
          expect(e.observedAt).toBe(NOW.toISOString());
          expect(e.source.length).toBeGreaterThan(0);
          expect(e.label.length).toBeGreaterThan(0);
          expect(e.value.length).toBeGreaterThan(0);
        }
      }
    };
    await fc.assert(
      fc.asyncProperty(refArb, vulnsArb, async (ref, ids) => {
        const { fetchImpl } = jsonFetch(osvBody(ids));
        check(await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 50 }));
      }),
      { numRuns: NUM_RUNS },
    );
    await fc.assert(
      fc.asyncProperty(refArb, vulnsArb, async (ref, ids) => {
        const { fetchImpl } = fakeFetchFrom({ kind: 'reject' });
        const content = JSON.stringify({ status: 200, body: osvBody(ids) });
        await withFixtureDir(ref, content, async (dir) => {
          check(
            await createOsvProvider({ fetchImpl }).collect(ref, {
              now: NOW,
              offline: true,
              timeoutMs: 50,
              fixturesDir: dir,
            }),
          );
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 4: Offline mode makes no network call
  it('Property 4: offline mode never calls fetch', async () => {
    // **Validates: Requirements 7.1**
    type FixtureState = 'undefined-dir' | 'missing' | 'corrupt' | 'valid';
    await fc.assert(
      fc.asyncProperty(
        refArb,
        vulnsArb,
        fc.constantFrom<FixtureState>('undefined-dir', 'missing', 'corrupt', 'valid'),
        async (ref, ids, state) => {
          const { fetchImpl, calls } = jsonFetch(osvBody(ids));
          const provider = createOsvProvider({ fetchImpl });
          if (state === 'undefined-dir') {
            await provider.collect(ref, { now: NOW, offline: true, timeoutMs: 50 });
          } else {
            const content =
              state === 'missing' ? undefined : state === 'corrupt' ? '{ nope' : JSON.stringify({ status: 200, body: osvBody(ids) });
            await withFixtureDir(ref, content, async (dir) => {
              await provider.collect(ref, { now: NOW, offline: true, timeoutMs: 50, fixturesDir: dir });
            });
          }
          expect(calls).toEqual([]);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 5: Organ and id restriction
  it('Property 5: only osv.malware or osv.vulnerability with organ osv', async () => {
    // **Validates: Requirements 4.1**
    const allowed = new Set(['osv.malware', 'osv.vulnerability']);
    await fc.assert(
      fc.asyncProperty(refArb, behaviorArb, async (ref, behavior) => {
        const { fetchImpl } = fakeFetchFrom(behavior);
        const signals = await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 50 });
        for (const s of signals) {
          expect(allowed.has(s.id)).toBe(true);
          expect(s.organ).toBe('osv');
        }
      }),
      { numRuns: NUM_RUNS },
    );
    await fc.assert(
      fc.asyncProperty(refArb, vulnsArb, async (ref, ids) => {
        const { fetchImpl } = jsonFetch(osvBody(ids));
        const signals = await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 50 });
        for (const s of signals) {
          expect(allowed.has(s.id)).toBe(true);
          expect(s.organ).toBe('osv');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 8: Offline Evidence source and fixture naming
  it('Property 8: offline reads <eco>__<encoded>.json and cites a relative fixture source', async () => {
    // **Validates: Requirements 5.4, 7.3**
    await fc.assert(
      fc.asyncProperty(refArb, vulnsArb.filter((ids) => ids.length > 0), async (ref, ids) => {
        const { fetchImpl, calls } = fakeFetchFrom({ kind: 'reject' });
        const dir = await mkdtemp(path.join(os.tmpdir(), 'osv-p8-'));
        try {
          // Expected name is built by hand, independent of osvFixturePath.
          const fileName = `${ref.ecosystem}__${encodeURIComponent(ref.normalizedName)}.json`;
          await mkdir(path.join(dir, 'osv'), { recursive: true });
          await writeFile(path.join(dir, 'osv', fileName), JSON.stringify({ status: 200, body: osvBody(ids) }));
          const signals = await createOsvProvider({ fetchImpl }).collect(ref, {
            now: NOW,
            offline: true,
            timeoutMs: 50,
            fixturesDir: dir,
          });
          expect(signals.length).toBeGreaterThan(0);
          for (const s of signals) {
            for (const e of s.evidence) {
              expect(e.source).toBe(`fixtures:osv/${fileName}`);
              expect(e.source).not.toContain(dir);
              expect(path.isAbsolute(e.source.replace(/^fixtures:/, ''))).toBe(false);
            }
          }
          expect(calls).toEqual([]);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 9: OSV advisory mapping
  it('Property 9: malware iff some id starts with MAL-, vulnerability iff some id does not', async () => {
    // **Validates: Requirements 4.2, 4.3**
    const idsArb = fc.array(fc.oneof(advisoryIdArb, fc.string({ minLength: 1, maxLength: 12 })), { maxLength: 8 });
    await fc.assert(
      fc.asyncProperty(refArb, idsArb, async (ref, ids) => {
        const { fetchImpl } = jsonFetch(osvBody(ids));
        const signals = await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 50 });
        const malware = signals.filter((s) => s.id === 'osv.malware');
        const vuln = signals.filter((s) => s.id === 'osv.vulnerability');
        expect(malware.length).toBe(ids.some((id) => id.startsWith('MAL-')) ? 1 : 0);
        expect(vuln.length).toBe(ids.some((id) => !id.startsWith('MAL-')) ? 1 : 0);
        for (const s of malware) expect(s.strength).toBe('decisive');
        for (const s of vuln) expect(s.strength).toBe('strong');
        expect(signals.length).toBe(malware.length + vuln.length);
      }),
      { numRuns: NUM_RUNS },
    );
    await fc.assert(
      fc.asyncProperty(refArb, idsArb, async (ref, ids) => {
        const { fetchImpl } = fakeFetchFrom({ kind: 'reject' });
        await withFixtureDir(ref, JSON.stringify({ status: 200, body: osvBody(ids) }), async (dir) => {
          const signals = await createOsvProvider({ fetchImpl }).collect(ref, {
            now: NOW,
            offline: true,
            timeoutMs: 50,
            fixturesDir: dir,
          });
          expect(signals.some((s) => s.id === 'osv.malware')).toBe(ids.some((id) => id.startsWith('MAL-')));
          expect(signals.some((s) => s.id === 'osv.vulnerability')).toBe(ids.some((id) => !id.startsWith('MAL-')));
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 11: OSV version never contains an operator
  it('Property 11: the OSV request has no version key or a bare version without operators', async () => {
    // **Validates: Requirements 4.4, 4.7**
    const bare = fc.stringMatching(/^[0-9]{1,2}\.[0-9]{1,2}(\.[0-9]{1,2})?$/);
    const opVersionArb = fc.option(
      fc.oneof(
        bare,
        bare.map((v) => `==${v}`),
        bare.map((v) => `===${v}`),
        bare.map((v) => `>=${v}`),
        bare.map((v) => `^${v}`),
        bare.map((v) => `~=${v}`),
        bare.map((v) => `!=${v}`),
        bare.map((v) => `<${v}`),
        bare.chain((a) => bare.map((b) => `>=${a},<${b}`)),
        bare.map((v) => `${v}.*`),
        fc.constantFrom('latest', '', '*', 'x'),
        fc.string({ maxLength: 12 }),
      ),
      { nil: undefined },
    );
    const refWithVersionArb = fc
      .tuple(refArb, opVersionArb)
      .map(([r, version]) => {
        const { version: _drop, ...rest } = r;
        return (version === undefined ? rest : { ...rest, version }) as PackageRef;
      });
    await fc.assert(
      fc.asyncProperty(refWithVersionArb, async (ref) => {
        const bodies: string[] = [];
        // Registry lookups fail, so non-exact versions fall back to a versionless OSV query.
        const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (String(input) !== 'https://api.osv.dev/v1/query') throw new Error('registry unreachable');
          bodies.push(String(init?.body ?? ''));
          return new Response(JSON.stringify({}), { status: 200 });
        }) as typeof fetch;
        await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 50 });
        expect(bodies.length).toBe(1);
        const query = JSON.parse(bodies[0] as string) as { version?: unknown };
        const exact = isExactVersion(ref.ecosystem, ref.version);
        if (exact === undefined) {
          expect(Object.prototype.hasOwnProperty.call(query, 'version')).toBe(false);
        } else {
          expect(query.version).toBe(exact);
        }
        if (Object.prototype.hasOwnProperty.call(query, 'version')) {
          expect(typeof query.version).toBe('string');
          expect(query.version as string).not.toMatch(/[=<>~^!]/);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 1: Bug condition. OSV is queried with the resolved latest version.
describe('osv latest version query', () => {
  const OSV_URL = 'https://api.osv.dev/v1/query';
  const versionTextArb = fc.string({ minLength: 1, maxLength: 20 });
  const tagArb = fc.stringMatching(/^[a-z]{1,8}$/);

  // Versions that are not exact for the ecosystem: absent, ranges, operators and tags.
  const rangeArb = fc.constantFrom('^1.2.3', '>=1', '~1.0', '~=1.4', '<3', '>=1,<2', '1.x', '*', 'latest', '');
  const nonExactVersionArb = (ecosystem: Ecosystem): fc.Arbitrary<string | undefined> =>
    fc
      .option(ecosystem === 'npm' ? fc.oneof(rangeArb, tagArb) : rangeArb, { nil: undefined })
      .filter((v) => isExactVersion(ecosystem, v) === undefined);

  const scenarioArb = fc
    .constantFrom<Ecosystem>('npm', 'pypi')
    .chain((ecosystem) =>
      fc.record({
        ecosystem: fc.constant(ecosystem),
        name: fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/),
        version: nonExactVersionArb(ecosystem),
        latest: versionTextArb,
        tagged: fc.option(versionTextArb, { nil: undefined }),
      }),
    );

  it('Property 1: OSV request body carries the version resolved from the registry', async () => {
    // **Validates: Requirements 2.1, 2.4, 2.5, 2.7**
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ ecosystem, name, version, latest, tagged }) => {
        const ref: PackageRef = {
          ecosystem,
          name,
          normalizedName: name,
          ...(version === undefined ? {} : { version }),
          source: 'cli',
        };
        // Expected value is computed independently of resolveLatestVersion.
        let expected = latest;
        let registryBody: unknown;
        if (ecosystem === 'npm') {
          const tags: Record<string, string> = { latest };
          if (version !== undefined && version !== '' && version !== 'latest' && tagged !== undefined) {
            tags[version] = tagged;
            expected = tagged;
          }
          registryBody = { 'dist-tags': tags };
        } else {
          registryBody = { info: { version: latest } };
        }

        const osvBodies: string[] = [];
        const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (String(input) === OSV_URL) {
            osvBodies.push(String(init?.body ?? ''));
            return new Response(JSON.stringify({}), { status: 200 });
          }
          return new Response(JSON.stringify(registryBody), { status: 200 });
        }) as typeof fetch;

        await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 5000 });

        expect(osvBodies.length).toBe(1);
        const query = JSON.parse(osvBodies[0] as string) as { version?: unknown };
        expect(query.version).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 2: Preservation. Exact versions skip the registry.
describe('osv exact version preservation', () => {
  const OSV_URL = 'https://api.osv.dev/v1/query';
  const num = fc.integer({ min: 0, max: 999 });
  const npmExactArb = fc
    .tuple(num, num, num, fc.constantFrom('', 'v'), fc.constantFrom('', '-beta.1', '-rc.2', '+build.5'))
    .map(([a, b, c, prefix, suffix]) => `${prefix}${a}.${b}.${c}${suffix}`);
  const pypiExactArb = fc
    .tuple(num, num, fc.option(num, { nil: undefined }), fc.constantFrom('', '==', '==='))
    .map(([a, b, c, op]) => `${op}${a}.${b}${c === undefined ? '' : `.${c}`}`);
  const exactRefArb: fc.Arbitrary<PackageRef> = fc
    .oneof(
      fc.tuple(fc.constant<Ecosystem>('npm'), npmExactArb),
      fc.tuple(fc.constant<Ecosystem>('pypi'), pypiExactArb),
    )
    .chain(([ecosystem, version]) =>
      fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/).map(
        (name): PackageRef => ({ ecosystem, name, normalizedName: name, version, source: 'cli' }),
      ),
    );

  it('Property 2: exact version is sent as-is and no registry URL is fetched', async () => {
    // **Validates: Requirements 3.1**
    await fc.assert(
      fc.asyncProperty(exactRefArb, async (ref) => {
        const expected = isExactVersion(ref.ecosystem, ref.version);
        expect(expected).toBeDefined();

        const urls: string[] = [];
        const osvBodies: string[] = [];
        const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const url = String(input);
          urls.push(url);
          if (url === OSV_URL) osvBodies.push(String(init?.body ?? ''));
          return new Response(JSON.stringify({}), { status: 200 });
        }) as typeof fetch;

        await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 5000 });

        expect(urls).toEqual([OSV_URL]);
        expect(osvBodies.length).toBe(1);
        const query = JSON.parse(osvBodies[0] as string) as { version?: unknown };
        expect(query.version).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 3: Fallback. Registry failure never blocks or softens the check.
describe('osv registry failure fallback', () => {
  const OSV_URL = 'https://api.osv.dev/v1/query';
  const NULL_BODY_STATUSES = new Set([204, 205, 304]);

  type RegistryFailure =
    | { kind: 'reject' }
    | { kind: 'abort' }
    | { kind: 'status'; status: number }
    | { kind: 'non-json'; text: string }
    | { kind: 'no-latest'; body: unknown };

  const failureArb: fc.Arbitrary<RegistryFailure> = fc.oneof(
    fc.constant<RegistryFailure>({ kind: 'reject' }),
    fc.constant<RegistryFailure>({ kind: 'abort' }),
    fc.integer({ min: 300, max: 599 }).map((status): RegistryFailure => ({ kind: 'status', status })),
    fc.constantFrom('', 'not json', '<html>', '{"dist-tags":').map((text): RegistryFailure => ({ kind: 'non-json', text })),
    fc
      .constantFrom<unknown>(
        {},
        [],
        null,
        'text',
        42,
        { 'dist-tags': {} },
        { 'dist-tags': { latest: '' } },
        { 'dist-tags': { latest: 5 } },
        { 'dist-tags': null },
        { info: {} },
        { info: { version: '' } },
        { info: null },
      )
      .map((body): RegistryFailure => ({ kind: 'no-latest', body })),
  );

  const noExactRefArb = refArb.filter((r) => isExactVersion(r.ecosystem, r.version) === undefined);
  const idsArb = fc.array(advisoryIdArb, { maxLength: 5 });

  function registryResponse(failure: RegistryFailure): Response {
    switch (failure.kind) {
      case 'status':
        return NULL_BODY_STATUSES.has(failure.status)
          ? new Response(null, { status: failure.status })
          : new Response(JSON.stringify({ 'dist-tags': { latest: '9.9.9' }, info: { version: '9.9.9' } }), {
              status: failure.status,
            });
      case 'non-json':
        return new Response(failure.text, { status: 200 });
      case 'no-latest':
        return new Response(JSON.stringify(failure.body), { status: 200 });
      default:
        throw new Error('unreachable');
    }
  }

  it('Property 3: registry failure sends an unversioned OSV query and maps the response as before', async () => {
    // **Validates: Requirements 2.3, 3.3**
    await fc.assert(
      fc.asyncProperty(noExactRefArb, failureArb, idsArb, async (ref, failure, ids) => {
        const osvBodies: string[] = [];
        const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (String(input) === OSV_URL) {
            osvBodies.push(String(init?.body ?? ''));
            return new Response(JSON.stringify(osvBody(ids)), { status: 200 });
          }
          if (failure.kind === 'reject') throw new Error('network down');
          if (failure.kind === 'abort') throw new DOMException('The operation was aborted.', 'AbortError');
          return registryResponse(failure);
        }) as typeof fetch;

        const signals = await createOsvProvider({ fetchImpl }).collect(ref, {
          now: NOW,
          offline: false,
          timeoutMs: 5000,
        });

        expect(osvBodies.length).toBe(1);
        const query = JSON.parse(osvBodies[0] as string) as Record<string, unknown>;
        expect(Object.prototype.hasOwnProperty.call(query, 'version')).toBe(false);

        const hasMalware = ids.some((id) => id.startsWith('MAL-'));
        const hasVuln = ids.some((id) => !id.startsWith('MAL-'));
        expect(signals.filter((s) => s.id === 'osv.malware').length).toBe(hasMalware ? 1 : 0);
        expect(signals.filter((s) => s.id === 'osv.vulnerability').length).toBe(hasVuln ? 1 : 0);
        expect(signals.length).toBe((hasMalware ? 1 : 0) + (hasVuln ? 1 : 0));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 4: Preservation. Offline reads only fixtures.
describe('osv offline preservation', () => {
  const demoFixturesDir = path.resolve(import.meta.dirname, '../../../../demo/fixtures');
  // Ids the fake network would return if it were ever reached; they must never show up.
  const NETWORK_ID = 'MAL-NETWORK-LEAK';

  it('Property 4: offline makes zero fetch calls and results come only from fixturesDir', async () => {
    // **Validates: Requirements 3.2, 3.7**
    const idsNonEmptyArb = fc.array(advisoryIdArb, { minLength: 1, maxLength: 6 });
    await fc.assert(
      fc.asyncProperty(refArb, fc.option(idsNonEmptyArb, { nil: undefined }), async (ref, fixtureIds) => {
        const { fetchImpl, calls } = jsonFetch(osvBody([NETWORK_ID]));
        const content = fixtureIds === undefined ? undefined : JSON.stringify({ status: 200, body: osvBody(fixtureIds) });
        await withFixtureDir(ref, content, async (dir) => {
          const signals = await createOsvProvider({ fetchImpl }).collect(ref, {
            now: NOW,
            offline: true,
            timeoutMs: 50,
            fixturesDir: dir,
          });
          expect(calls).toEqual([]);
          if (fixtureIds === undefined) {
            expect(signals).toEqual([]);
            return;
          }
          const fileName = `${ref.ecosystem}__${encodeURIComponent(ref.normalizedName)}.json`;
          const malware = fixtureIds.find((id) => id.startsWith('MAL-'));
          const vuln = fixtureIds.find((id) => !id.startsWith('MAL-'));
          const expectedValues = [malware, vuln].filter((v): v is string => v !== undefined).sort();
          const evidence = signals.flatMap((s) => s.evidence);
          expect(evidence.map((e) => e.value).sort()).toEqual(expectedValues);
          for (const e of evidence) {
            expect(e.source).toBe(`fixtures:osv/${fileName}`);
            expect(e.value).not.toBe(NETWORK_ID);
          }
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 4: offline with the demo fixtures dir never fetches and keeps the demo verdict signals', async () => {
    // **Validates: Requirements 3.2, 3.7**
    const demoNames = ['demo-malware-lib', 'demo-vulnerable-lib', 'demo-healthy-lib'] as const;
    const expectedId = {
      'demo-malware-lib': 'osv.malware',
      'demo-vulnerable-lib': 'osv.vulnerability',
      'demo-healthy-lib': undefined,
    } as const;
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...demoNames), fc.integer({ min: 1, max: 5000 }), async (name, timeoutMs) => {
        const { fetchImpl, calls } = jsonFetch(osvBody([NETWORK_ID]));
        const ref: PackageRef = { ecosystem: 'npm', name, normalizedName: name, source: 'cli' };
        const signals = await createOsvProvider({ fetchImpl }).collect(ref, {
          now: NOW,
          offline: true,
          timeoutMs,
          fixturesDir: demoFixturesDir,
        });
        expect(calls).toEqual([]);
        const id = expectedId[name];
        expect(signals.map((s) => s.id)).toEqual(id === undefined ? [] : [id]);
        for (const s of signals) {
          for (const e of s.evidence) expect(e.source.startsWith('fixtures:osv/')).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 5: Helper totality and purity.
describe('resolveLatestVersion totality and purity', () => {
  // Arbitrary ref versions include wrong types (numbers, null, objects) to probe the helper.
  const anyRefVersionArb = fc.oneof(
    fc.string({ maxLength: 12 }),
    fc.constantFrom('latest', 'next', '^1.2.3', '', 'constructor', '__proto__'),
    fc.anything(),
  );
  // Bodies that look like registry documents but carry arbitrary, possibly wrong-typed, fields.
  const registryLikeArb = fc.oneof(
    fc.record({ 'dist-tags': fc.anything() }),
    fc.record({ 'dist-tags': fc.dictionary(fc.string({ maxLength: 8 }), fc.anything()) }),
    fc.record({ info: fc.anything() }),
    fc.record({ info: fc.record({ version: fc.anything() }) }),
  );
  const bodyArb = fc.oneof(fc.anything(), fc.jsonValue(), registryLikeArb);

  it('Property 5: returns a non-empty string or undefined, never throws, and is repeatable', () => {
    // **Validates: Requirements 2.1, 2.3**
    fc.assert(
      fc.property(fc.constantFrom<Ecosystem>('npm', 'pypi'), anyRefVersionArb, bodyArb, (ecosystem, version, body) => {
        const ref = { version } as Pick<PackageRef, 'version'>;
        const first = resolveLatestVersion(ecosystem, ref, body);
        const second = resolveLatestVersion(ecosystem, ref, body);
        expect(first === undefined || (typeof first === 'string' && first.length > 0)).toBe(true);
        expect(second).toBe(first);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 6: Dist-tag selection.
describe('resolveLatestVersion dist-tag selection', () => {
  const tagNameArb = fc.stringMatching(/^[a-z]{1,8}$/);
  const nonEmptyArb = fc.string({ minLength: 1, maxLength: 20 });
  // Tag values that the helper must reject: empty strings and wrong types.
  const badTagValueArb = fc.constantFrom<unknown>('', 0, 42, null, true, [], {});
  const tagValueArb = fc.oneof(nonEmptyArb, badTagValueArb);

  it('Property 6: npm returns dist-tags[tag] when a non-empty string, else dist-tags.latest', () => {
    // **Validates: Requirements 2.1, 2.7**
    fc.assert(
      fc.property(
        tagNameArb,
        fc.dictionary(tagNameArb, tagValueArb, { maxKeys: 5 }),
        fc.option(tagValueArb, { nil: undefined }),
        nonEmptyArb,
        (tag, otherTags, tagValue, latest) => {
          const distTags: Record<string, unknown> = { ...otherTags };
          if (tagValue !== undefined) distTags[tag] = tagValue;
          distTags.latest = latest;
          const body = { 'dist-tags': distTags };

          // Expected value computed independently of the helper.
          const picked = distTags[tag];
          const expected = typeof picked === 'string' && picked.length > 0 ? picked : latest;

          expect(resolveLatestVersion('npm', { version: tag }, body)).toBe(expected);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 6: PyPI returns info.version whatever the ref version is', () => {
    // **Validates: Requirements 2.1, 2.7**
    fc.assert(
      fc.property(
        fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
        nonEmptyArb,
        (version, infoVersion) => {
          const ref = (version === undefined ? {} : { version }) as Pick<PackageRef, 'version'>;
          expect(resolveLatestVersion('pypi', ref, { info: { version: infoVersion } })).toBe(infoVersion);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

// Feature: osv-latest-version-query, Property 7: Signal mapping preserved.
describe('osv signal mapping preserved', () => {
  const OSV_URL = 'https://api.osv.dev/v1/query';
  const idsArb = fc.array(fc.oneof(advisoryIdArb, fc.string({ minLength: 1, maxLength: 12 })), { maxLength: 8 });
  const resolvedArb = fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: undefined });
  // Registry resolves (version found) or fails (rejected fetch).
  const registryModeArb = fc.constantFrom('resolves', 'fails');
  const noExactRefArb = refArb.filter((r) => isExactVersion(r.ecosystem, r.version) === undefined);

  it('Property 7: malware iff a MAL- id, vulnerability iff another id, organ osv, evidence present', async () => {
    // **Validates: Requirements 2.4, 3.4, 3.5, 3.6**
    await fc.assert(
      fc.asyncProperty(noExactRefArb, idsArb, resolvedArb, registryModeArb, async (ref, ids, resolved, mode) => {
        const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
          if (String(input) === OSV_URL) return new Response(JSON.stringify(osvBody(ids)), { status: 200 });
          if (mode === 'fails' || resolved === undefined) throw new Error('registry down');
          const body = ref.ecosystem === 'npm' ? { 'dist-tags': { latest: resolved } } : { info: { version: resolved } };
          return new Response(JSON.stringify(body), { status: 200 });
        }) as typeof fetch;

        const signals = await createOsvProvider({ fetchImpl }).collect(ref, {
          now: NOW,
          offline: false,
          timeoutMs: 5000,
        });

        const hasMalware = ids.some((id) => id.startsWith('MAL-'));
        const hasVuln = ids.some((id) => !id.startsWith('MAL-'));
        const malware = signals.filter((s) => s.id === 'osv.malware');
        const vuln = signals.filter((s) => s.id === 'osv.vulnerability');
        expect(malware.length).toBe(hasMalware ? 1 : 0);
        expect(vuln.length).toBe(hasVuln ? 1 : 0);
        for (const s of malware) expect(s.strength).toBe('decisive');
        for (const s of vuln) expect(s.strength).toBe('strong');
        expect(signals.length).toBe(malware.length + vuln.length);
        for (const s of signals) {
          expect(s.organ).toBe('osv');
          expect(s.id.startsWith('osv.')).toBe(true);
          expect(s.evidence.length).toBeGreaterThanOrEqual(1);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('remainingMs properties', () => {
  it('Property 8: remainingMs equals max(0, deadline - nowMs) and is never negative', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e9, max: 1e9 }), fc.integer({ min: -1e9, max: 1e9 }), (deadline, nowMs) => {
        const r = remainingMs(deadline, nowMs);
        expect(r).toBe(Math.max(0, deadline - nowMs));
        expect(r).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 8: registry plus OSV budget never exceeds timeoutMs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e6 }),
        fc.integer({ min: 0, max: 1e5 }),
        fc.nat(1e5),
        fc.nat(1e5),
        (s, timeoutMs, startDelay, rawDuration) => {
          const deadline = s + timeoutMs;
          const n1 = s + startDelay;
          const e = Math.min(rawDuration, remainingMs(deadline, n1));
          const r2 = remainingMs(deadline, n1 + e);
          if (n1 + e <= deadline) {
            expect(n1 + e - s + r2).toBeLessThanOrEqual(timeoutMs);
          } else {
            expect(r2).toBe(0);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('osv budget exhaustion', () => {
  // Single example, not a property: it needs a small real timeout to let the shared budget run out.
  it('Property 8: a registry call that spends the whole budget skips OSV and returns []', async () => {
    // **Validates: Requirements 2.6, 3.3**
    const OSV_URL = 'https://api.osv.dev/v1/query';
    const urls: string[] = [];
    // Resolves only once its AbortSignal fires, and then answers with a usable latest version.
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      const signal = init?.signal;
      if (url === OSV_URL || signal == null) throw new Error('OSV must not be called');
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return new Response(JSON.stringify({ 'dist-tags': { latest: '1.7.9' } }), { status: 200 });
    }) as typeof fetch;
    const ref: PackageRef = { ecosystem: 'npm', name: 'axios', normalizedName: 'axios', source: 'cli' };

    const result = await createOsvProvider({ fetchImpl }).collect(ref, { now: NOW, offline: false, timeoutMs: 30 });

    expect(result).toEqual([]);
    expect(urls).toEqual(['https://registry.npmjs.org/axios']);
    expect(urls).not.toContain(OSV_URL);
    expect(result.filter((s) => s.strength !== 'weak' || s.id.startsWith('osv.'))).toEqual([]);
  });
});
