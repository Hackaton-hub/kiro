import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRegistryProvider, registryFixturePath } from '../../src/providers/registry.js';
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

const onlineCtx = (timeoutMs = 50): CheckContext => ({ now: NOW, offline: false, timeoutMs });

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

// A "world" is a registry state: main response, plus the npm weekly downloads figure.
interface World {
  status: number;
  body: unknown;
  downloads: number | 'fail' | 'garbage';
}
const DAY_MS = 24 * 60 * 60 * 1000;

function registryBody(ecosystem: Ecosystem, created: string | undefined, versions: string[]): unknown {
  if (ecosystem === 'npm') {
    return {
      versions: Object.fromEntries(versions.map((v) => [v, {}])),
      ...(created === undefined ? {} : { time: { created } }),
    };
  }
  return {
    releases: Object.fromEntries(
      versions.map((v) => [v, created === undefined ? [] : [{ upload_time_iso_8601: created }]]),
    ),
  };
}

const createdArb = fc.oneof(
  fc.integer({ min: -90 * 24, max: 5 * 24 }).map((h) => new Date(NOW.getTime() + h * 3600_000).toISOString()),
  fc.constantFrom<string | undefined>(undefined, 'not-a-date', ''),
);
const versionsArb = fc.uniqueArray(fc.constantFrom('1.0.0', '1.2.3', '2.0.0', '2.31', '3.4.5'), { maxLength: 4 });
const downloadsArb = fc.oneof(
  fc.integer({ min: 0, max: 1000 }),
  fc.constantFrom<'fail' | 'garbage'>('fail', 'garbage'),
);
const worldArb = (ecosystem: Ecosystem): fc.Arbitrary<World> =>
  fc.oneof(
    fc
      .record({ created: createdArb, versions: versionsArb, downloads: downloadsArb })
      .map(({ created, versions, downloads }) => ({
        status: 200,
        body: registryBody(ecosystem, created, versions),
        downloads,
      })),
    fc.constant<World>({ status: 404, body: { error: 'Not found' }, downloads: 'fail' }),
  );

const ecoRefWorldArb = fc
  .constantFrom<Ecosystem>('npm', 'pypi')
  .chain((eco) => fc.tuple(refArb.map((r) => ({ ...r, ecosystem: eco })), worldArb(eco)));

// Routes by URL: api.npmjs.org gives downloads, anything else gives the main response.
function worldFetch(world: World): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith('https://api.npmjs.org/')) {
      if (world.downloads === 'fail') throw new Error('downloads down');
      if (world.downloads === 'garbage') return new Response(JSON.stringify({ downloads: 'many' }), { status: 200 });
      return new Response(JSON.stringify({ downloads: world.downloads }), { status: 200 });
    }
    return new Response(JSON.stringify(world.body), { status: world.status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

async function writeWorldFixture(dir: string, ref: PackageRef, world: World): Promise<string> {
  const file = registryFixturePath(dir, ref);
  await mkdir(path.dirname(file), { recursive: true });
  const weeklyDownloads = typeof world.downloads === 'number' ? { weeklyDownloads: world.downloads } : {};
  await writeFile(file, JSON.stringify({ status: world.status, ...weeklyDownloads, body: world.body }));
  return file;
}

describe('registryProvider properties', () => {
  // Feature: s2-registries, Property 1: Never throws, always returns an array
  it('Property 1: never throws and always returns an array', async () => {
    // **Validates: Requirements 3.2**
    await fc.assert(
      fc.asyncProperty(refArb, behaviorArb, fc.boolean(), fc.option(fc.string(), { nil: undefined }), async (ref, behavior, offline, dir) => {
        const { fetchImpl } = fakeFetchFrom(behavior);
        const provider = createRegistryProvider({ fetchImpl });
        const ctx: CheckContext = { now: NOW, offline, timeoutMs: 50, ...(dir === undefined ? {} : { fixturesDir: dir }) };
        const result = await provider.collect(ref, ctx);
        expect(Array.isArray(result)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 2: Failures are never favourable and never registry.not_found
  it('Property 2: failures give exactly one strong net.unreachable', async () => {
    // **Validates: Requirements 3.1, 3.3, 7.4, 7.6**
    const failureArb: fc.Arbitrary<FakeBehavior> = fc.oneof(
      fc.constant({ kind: 'reject' as const }),
      fc.record({
        kind: fc.constant('json' as const),
        status: fc.integer({ min: 201, max: 599 }).filter((s) => s !== 404),
        body: fc.jsonValue(),
      }),
      fc.record({ kind: fc.constant('text' as const), status: fc.constant(200), text: fc.constant('<html>not json') }),
      fc.record({
        kind: fc.constant('json' as const),
        status: fc.constant(200),
        body: fc.oneof(fc.constant(null), fc.integer(), fc.string(), fc.array(fc.integer())),
      }),
    );
    const assertUnreachable = (signals: Awaited<ReturnType<ReturnType<typeof createRegistryProvider>['collect']>>) => {
      expect(signals).toHaveLength(1);
      expect(signals[0]?.id).toBe('net.unreachable');
      expect(signals[0]?.strength).toBe('strong');
    };

    await fc.assert(
      fc.asyncProperty(refArb, failureArb, async (ref, behavior) => {
        const { fetchImpl } = fakeFetchFrom(behavior);
        assertUnreachable(await createRegistryProvider({ fetchImpl }).collect(ref, onlineCtx()));
      }),
      { numRuns: NUM_RUNS },
    );

    const root = await mkdtemp(path.join(os.tmpdir(), 'registry-prop2-'));
    try {
      const corruptArb = fc.constantFrom<string | undefined>(
        undefined, // file missing
        '{not json',
        '[]',
        '{"status":"200","body":{}}',
        '{"body":{}}',
      );
      await fc.assert(
        fc.asyncProperty(refArb, fc.boolean(), corruptArb, async (ref, withDir, content) => {
          const { fetchImpl } = fakeFetchFrom({ kind: 'reject' });
          const provider = createRegistryProvider({ fetchImpl });
          const dir = await mkdtemp(path.join(root, 'run-'));
          if (content !== undefined) {
            const file = registryFixturePath(dir, ref);
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, content);
          }
          const ctx: CheckContext = { now: NOW, offline: true, timeoutMs: 50, ...(withDir ? { fixturesDir: dir } : {}) };
          assertUnreachable(await provider.collect(ref, ctx));
        }),
        { numRuns: NUM_RUNS },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Feature: s2-registries, Property 3: Every signal has Evidence
  it('Property 3: every signal has Evidence with observedAt = ctx.now and a non-empty source', async () => {
    // **Validates: Requirements 5.1, 5.3, 5.4**
    const check = (signals: Awaited<ReturnType<ReturnType<typeof createRegistryProvider>['collect']>>) => {
      for (const s of signals) {
        expect(s.evidence.length).toBeGreaterThanOrEqual(1);
        for (const e of s.evidence) {
          expect(e.observedAt).toBe(NOW.toISOString());
          expect(e.source.length).toBeGreaterThan(0);
        }
      }
    };
    await fc.assert(
      fc.asyncProperty(ecoRefWorldArb, async ([ref, world]) => {
        const { fetchImpl } = worldFetch(world);
        check(await createRegistryProvider({ fetchImpl }).collect(ref, onlineCtx()));
      }),
      { numRuns: NUM_RUNS },
    );
    await fc.assert(
      fc.asyncProperty(refArb, behaviorArb, async (ref, behavior) => {
        const { fetchImpl } = fakeFetchFrom(behavior);
        check(await createRegistryProvider({ fetchImpl }).collect(ref, onlineCtx()));
      }),
      { numRuns: NUM_RUNS },
    );

    const root = await mkdtemp(path.join(os.tmpdir(), 'registry-prop3-'));
    try {
      await fc.assert(
        fc.asyncProperty(ecoRefWorldArb, async ([ref, world]) => {
          const dir = await mkdtemp(path.join(root, 'run-'));
          await writeWorldFixture(dir, ref, world);
          const ctx: CheckContext = { now: NOW, offline: true, timeoutMs: 50, fixturesDir: dir };
          check(await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(ref, ctx));
        }),
        { numRuns: NUM_RUNS },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Feature: s2-registries, Property 4: Offline mode makes no network call
  it('Property 4: offline mode never calls fetch', async () => {
    // **Validates: Requirements 7.1**
    const root = await mkdtemp(path.join(os.tmpdir(), 'registry-prop4-'));
    try {
      const stateArb = fc.constantFrom('undefined-dir', 'missing', 'corrupt', 'valid');
      await fc.assert(
        fc.asyncProperty(ecoRefWorldArb, stateArb, async ([ref, world], state) => {
          const { fetchImpl, calls } = worldFetch(world);
          const dir = await mkdtemp(path.join(root, 'run-'));
          if (state === 'valid') await writeWorldFixture(dir, ref, world);
          if (state === 'corrupt') {
            const file = registryFixturePath(dir, ref);
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, '{broken');
          }
          const ctx: CheckContext = {
            now: NOW,
            offline: true,
            timeoutMs: 50,
            ...(state === 'undefined-dir' ? {} : { fixturesDir: dir }),
          };
          await createRegistryProvider({ fetchImpl }).collect(ref, ctx);
          expect(calls).toEqual([]);
        }),
        { numRuns: NUM_RUNS },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Feature: s2-registries, Property 5: Organ and id restriction
  it('Property 5: only registry ids and organ "registry"', async () => {
    // **Validates: Requirements 1.1**
    const allowed = new Set([
      'registry.not_found',
      'registry.version_missing',
      'registry.young',
      'registry.low_downloads',
      'net.unreachable',
    ]);
    const check = (signals: Awaited<ReturnType<ReturnType<typeof createRegistryProvider>['collect']>>) => {
      for (const s of signals) {
        expect(allowed.has(s.id)).toBe(true);
        expect(s.organ).toBe('registry');
      }
    };
    await fc.assert(
      fc.asyncProperty(ecoRefWorldArb, async ([ref, world]) => {
        check(await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(ref, onlineCtx()));
      }),
      { numRuns: NUM_RUNS },
    );
    await fc.assert(
      fc.asyncProperty(refArb, behaviorArb, async (ref, behavior) => {
        check(await createRegistryProvider({ fetchImpl: fakeFetchFrom(behavior).fetchImpl }).collect(ref, onlineCtx()));
      }),
      { numRuns: NUM_RUNS },
    );
    const root = await mkdtemp(path.join(os.tmpdir(), 'registry-prop5-'));
    try {
      await fc.assert(
        fc.asyncProperty(ecoRefWorldArb, async ([ref, world]) => {
          const dir = await mkdtemp(path.join(root, 'run-'));
          await writeWorldFixture(dir, ref, world);
          const ctx: CheckContext = { now: NOW, offline: true, timeoutMs: 50, fixturesDir: dir };
          check(await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(ref, ctx));
        }),
        { numRuns: NUM_RUNS },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Feature: s2-registries, Property 6: Young only within 30 days
  it('Property 6: registry.young iff the creation date is valid and later than now - 30 days', async () => {
    // **Validates: Requirements 2.1, 2.2**
    const nowArb = fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2035-01-01T00:00:00Z'), noInvalidDate: true });
    const createdSpecArb = fc.oneof(
      fc.record({ kind: fc.constant('offset' as const), ms: fc.integer({ min: -3 * DAY_MS, max: 3 * DAY_MS }) }),
      fc.record({ kind: fc.constant('far' as const), days: fc.integer({ min: -3650, max: 3650 }) }),
      fc.record({ kind: fc.constant('bad' as const), raw: fc.constantFrom<string | undefined>(undefined, '', 'garbage', '2026-13-45') }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Ecosystem>('npm', 'pypi'),
        nameArb,
        nowArb,
        createdSpecArb,
        async (ecosystem, name, now, spec) => {
          const threshold = now.getTime() - 30 * DAY_MS;
          let created: string | undefined;
          let expected: boolean;
          if (spec.kind === 'offset') {
            created = new Date(threshold + spec.ms).toISOString();
            expected = spec.ms > 0;
          } else if (spec.kind === 'far') {
            created = new Date(now.getTime() + spec.days * DAY_MS).toISOString();
            expected = now.getTime() + spec.days * DAY_MS > threshold;
          } else {
            created = spec.raw;
            expected = false;
          }
          const ref: PackageRef = { ecosystem, name, normalizedName: name, source: 'cli' };
          const world: World = { status: 200, body: registryBody(ecosystem, created, ['1.0.0']), downloads: 5000 };
          const signals = await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(ref, {
            now,
            offline: false,
            timeoutMs: 50,
          });
          expect(signals.some((s) => s.id === 'registry.young')).toBe(expected);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s2-registries, Property 7: Low downloads only for npm below 100
  it('Property 7: registry.low_downloads iff npm and a readable value below 100', async () => {
    // **Validates: Requirements 2.3, 2.4, 2.5**
    const valueArb = fc.oneof(
      fc.integer({ min: 90, max: 110 }),
      fc.integer({ min: 0, max: 1_000_000 }),
      fc.constantFrom<'fail' | 'garbage'>('fail', 'garbage'),
    );
    const mk = (ecosystem: Ecosystem, name: string): PackageRef => ({
      ecosystem,
      name,
      normalizedName: name,
      source: 'cli',
    });
    const oldDate = new Date(NOW.getTime() - 400 * DAY_MS).toISOString();
    const expectedFor = (ecosystem: Ecosystem, v: World['downloads']) =>
      ecosystem === 'npm' && typeof v === 'number' && v < 100;

    await fc.assert(
      fc.asyncProperty(fc.constantFrom<Ecosystem>('npm', 'pypi'), nameArb, valueArb, async (ecosystem, name, downloads) => {
        const world: World = { status: 200, body: registryBody(ecosystem, oldDate, ['1.0.0']), downloads };
        const signals = await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(
          mk(ecosystem, name),
          onlineCtx(),
        );
        expect(signals.some((s) => s.id === 'registry.low_downloads')).toBe(expectedFor(ecosystem, downloads));
      }),
      { numRuns: NUM_RUNS },
    );

    const root = await mkdtemp(path.join(os.tmpdir(), 'registry-prop7-'));
    try {
      await fc.assert(
        fc.asyncProperty(fc.constantFrom<Ecosystem>('npm', 'pypi'), nameArb, valueArb, async (ecosystem, name, downloads) => {
          const ref = mk(ecosystem, name);
          const world: World = { status: 200, body: registryBody(ecosystem, oldDate, ['1.0.0']), downloads };
          const dir = await mkdtemp(path.join(root, 'run-'));
          await writeWorldFixture(dir, ref, world);
          const signals = await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(ref, {
            now: NOW,
            offline: true,
            timeoutMs: 50,
            fixturesDir: dir,
          });
          expect(signals.some((s) => s.id === 'registry.low_downloads')).toBe(expectedFor(ecosystem, downloads));
        }),
        { numRuns: NUM_RUNS },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Feature: s2-registries, Property 8: Offline Evidence source and fixture naming
  it('Property 8: offline reads <eco>__<encoded>.json and cites fixtures:registry/<file>', async () => {
    // **Validates: Requirements 5.4, 7.2**
    const root = await mkdtemp(path.join(os.tmpdir(), 'registry-prop8-'));
    try {
      await fc.assert(
        fc.asyncProperty(ecoRefWorldArb, fc.boolean(), async ([ref, world], present) => {
          const dir = await mkdtemp(path.join(root, 'run-'));
          const expectedFile = `${ref.ecosystem}__${encodeURIComponent(ref.normalizedName)}.json`;
          if (present) {
            const written = await writeWorldFixture(dir, ref, world);
            expect(written).toBe(path.join(dir, 'registry', expectedFile));
          }
          const { fetchImpl } = worldFetch(world);
          const signals = await createRegistryProvider({ fetchImpl }).collect(ref, {
            now: NOW,
            offline: true,
            timeoutMs: 50,
            fixturesDir: dir,
          });
          if (present && world.status === 404) expect(signals.map((s) => s.id)).toEqual(['registry.not_found']);
          if (!present) expect(signals.map((s) => s.id)).toEqual(['net.unreachable']);
          // A healthy fixture legitimately yields no signal, so only assert when one is expected.
          if (!present || world.status === 404) expect(signals.length).toBeGreaterThan(0);
          for (const s of signals) {
            for (const e of s.evidence) {
              expect(e.source).toBe(`fixtures:registry/${expectedFile}`);
              expect(e.source).not.toContain(dir);
              expect(path.isAbsolute(e.source.replace(/^fixtures:/, ''))).toBe(false);
            }
          }
        }),
        { numRuns: NUM_RUNS },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Feature: s2-registries, Property 10: Exact versions only
  it('Property 10: registry.version_missing only for an Exact_Version absent from the registry', async () => {
    // **Validates: Requirements 1.3, 1.4**
    const pool = ['1.0.0', '1.2.3', '2.0.0', '2.31.0', '3.4.5'];
    const npmRangeOps = ['^', '~', '>=', '<=', '>', '<', '=', '~>'];
    const pypiRangeOps = ['>=', '<=', '>', '<', '~=', '!='];
    type Spec =
      | { kind: 'exact'; target: string; op: '' | '==' | '===' }
      | { kind: 'range'; raw: string }
      | { kind: 'absent' };
    const specArb = (eco: Ecosystem): fc.Arbitrary<Spec> =>
      fc.oneof(
        fc.record({
          kind: fc.constant('exact' as const),
          target: fc.constantFrom(...pool),
          op: eco === 'npm' ? fc.constant('' as const) : fc.constantFrom('==' as const, '===' as const),
        }),
        fc.record({
          kind: fc.constant('range' as const),
          raw: fc.oneof(
            fc.tuple(fc.constantFrom(...(eco === 'npm' ? npmRangeOps : pypiRangeOps)), fc.constantFrom(...pool)).map(
              ([op, v]) => `${op}${v}`,
            ),
            fc.constantFrom(
              ...(eco === 'npm' ? ['1.x', '*', '1.0.0 || 2.0.0', '>=1.0.0 <2.0.0'] : ['==1.*', '>=1.0,<2.0', '~=1.4,!=1.4.2']),
            ),
          ),
        }),
        fc.constant({ kind: 'absent' as const }),
      );
    const caseArb = fc
      .constantFrom<Ecosystem>('npm', 'pypi')
      .chain((eco) => fc.tuple(fc.constant(eco), nameArb, fc.uniqueArray(fc.constantFrom(...pool), { maxLength: 5 }), specArb(eco)));
    const oldDate = new Date(NOW.getTime() - 400 * DAY_MS).toISOString();

    await fc.assert(
      fc.asyncProperty(caseArb, async ([ecosystem, name, published, spec]) => {
        const version = spec.kind === 'exact' ? `${spec.op}${spec.target}` : spec.kind === 'range' ? spec.raw : undefined;
        const ref: PackageRef = {
          ecosystem,
          name,
          normalizedName: name,
          ...(version === undefined ? {} : { version }),
          source: 'cli',
        };
        const world: World = { status: 200, body: registryBody(ecosystem, oldDate, published), downloads: 5000 };
        const signals = await createRegistryProvider({ fetchImpl: worldFetch(world).fetchImpl }).collect(ref, onlineCtx());
        const missing = signals.filter((s) => s.id === 'registry.version_missing');
        const expected = spec.kind === 'exact' && !published.includes(spec.target);
        expect(missing).toHaveLength(expected ? 1 : 0);
        if (expected) expect(missing[0]?.strength).toBe('strong');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
