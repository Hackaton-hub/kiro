import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createOsvProvider, osvFixturePath } from '../../src/providers/osv.js';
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
