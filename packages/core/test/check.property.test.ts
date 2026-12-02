import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { check } from '../src/check.js';
import { judge } from '../src/judge.js';
import type {
  CheckContext,
  Ecosystem,
  Organ,
  PackageRef,
  Signal,
  SignalId,
  SignalProvider,
  Verdict,
} from '../src/types.js';

// ---------------------------------------------------------------------------
// Shared helpers and arbitraries (reused by the later properties in this file).
// Only fake providers are used: no real provider, no network.
// ---------------------------------------------------------------------------

const NUM_RUNS = 100;
const NOW = new Date('2026-11-26T10:00:00Z');

const ORGANS: Organ[] = ['registry', 'osv', 'name', 'grimoire', 'ledger', 'clock', 'medium', 'eye'];

// One signal id per organ, so a fake provider only emits ids of its own organ.
const SIGNAL_ID_BY_ORGAN: Record<Organ, SignalId> = {
  registry: 'registry.young',
  osv: 'osv.vulnerability',
  name: 'name.lookalike',
  grimoire: 'grimoire.known_ghost',
  ledger: 'ledger.absent_then_published',
  clock: 'clock.born_after_cutoff',
  medium: 'medium.incoherent',
  eye: 'eye.network',
};

type Behavior = 'signals' | 'non-array' | 'reject' | 'throw-sync' | 'hang';

const BEHAVIORS: Behavior[] = ['signals', 'non-array', 'reject', 'throw-sync', 'hang'];

interface ProviderSpec {
  organ: Organ;
  behavior: Behavior;
  signalCount: number;
}

function fakeSignal(organ: Organ, index: number): Signal {
  const id = SIGNAL_ID_BY_ORGAN[organ];
  return {
    id,
    organ,
    strength: 'weak',
    summary: `fake ${id} #${index}`,
    evidence: [{ label: 'fake', value: `${organ}:${index}`, source: 'test', observedAt: NOW.toISOString() }],
  };
}

function buildProvider(spec: ProviderSpec): SignalProvider {
  const { organ, behavior, signalCount } = spec;
  switch (behavior) {
    case 'signals':
      return {
        organ,
        collect: async () => Array.from({ length: signalCount }, (_, i) => fakeSignal(organ, i)),
      };
    case 'non-array':
      // Deliberately violates the contract to check that check() copes.
      return { organ, collect: (async () => undefined) as unknown as SignalProvider['collect'] };
    case 'reject':
      return { organ, collect: () => Promise.reject(new Error('boom')) };
    case 'throw-sync':
      return {
        organ,
        collect: () => {
          throw new Error('sync boom');
        },
      };
    case 'hang':
      return { organ, collect: () => new Promise<Signal[]>(() => {}) };
  }
}

const providerSpecArb: fc.Arbitrary<ProviderSpec> = fc.record({
  organ: fc.constantFrom(...ORGANS),
  behavior: fc.constantFrom(...BEHAVIORS),
  signalCount: fc.integer({ min: 0, max: 3 }),
});

const providerSpecsArb: fc.Arbitrary<ProviderSpec[]> = fc.array(providerSpecArb, { maxLength: 8 });

const ecosystemArb: fc.Arbitrary<Ecosystem> = fc.constantFrom<Ecosystem>('npm', 'pypi');

// Names are arbitrary strings: check() must not depend on the name being valid.
const packageRefArb: fc.Arbitrary<PackageRef> = fc
  .record({ ecosystem: ecosystemArb, name: fc.string({ maxLength: 40 }) })
  .map(({ ecosystem, name }) => ({
    ecosystem,
    name,
    normalizedName: name.toLowerCase(),
    source: 'cli' as const,
  }));

const timeoutMsArb = fc.integer({ min: 1, max: 5000 });

function makeCtx(timeoutMs: number): CheckContext {
  return { now: NOW, offline: true, timeoutMs };
}

// Runs check() under fake timers and advances past the 2 * timeoutMs deadline
// so that hanging providers are cut off.
async function runCheck(ref: PackageRef, ctx: CheckContext, specs: ProviderSpec[]): Promise<Verdict> {
  const pending = check(ref, ctx, { providers: specs.map(buildProvider) });
  await vi.advanceTimersByTimeAsync(2 * ctx.timeoutMs + 1);
  return pending;
}

describe('check (properties)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Feature: s3a-check, Property 1: Check never throws
  // **Validates: Requirements 1.5, 1.6, 1.7**
  it('Property 1: check always resolves to a Verdict and never rejects', async () => {
    await fc.assert(
      fc.asyncProperty(packageRefArb, timeoutMsArb, providerSpecsArb, async (ref, timeoutMs, specs) => {
        const verdict = await runCheck(ref, makeCtx(timeoutMs), specs);
        expect(verdict).toBeDefined();
        expect(['ALLOW', 'REVIEW', 'BLOCK']).toContain(verdict.action);
        expect(Array.isArray(verdict.signals)).toBe(true);
        expect(verdict.package).toEqual(ref);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s3a-check, Property 2: Signals are the providers' signals, concatenated in order
  // **Validates: Requirements 1.1, 1.2, 1.4, 1.5, 1.6**
  it("Property 2: verdict.signals is the providers' signals in list order, not settlement order", async () => {
    const entryArb = fc.record({
      spec: providerSpecArb,
      delayFraction: fc.double({ min: 0, max: 1, noNaN: true }),
    });
    await fc.assert(
      fc.asyncProperty(
        packageRefArb,
        timeoutMsArb,
        fc.array(entryArb, { maxLength: 8 }),
        async (ref, timeoutMs, entries) => {
          const ctx = makeCtx(timeoutMs);
          const expected: string[] = [];
          const providers: SignalProvider[] = entries.map(({ spec, delayFraction }, position) => {
            // Delays stay below the 2 * timeoutMs deadline but differ per provider,
            // so settlement order differs from list order.
            const delay = Math.floor(delayFraction * timeoutMs);
            const tag = (i: number): Signal => ({
              ...fakeSignal(spec.organ, i),
              summary: `provider ${position} signal ${i}`,
            });
            const later = <T>(fn: () => T): Promise<T> =>
              new Promise<T>((resolve, reject) =>
                setTimeout(() => {
                  try {
                    resolve(fn());
                  } catch (e) {
                    reject(e);
                  }
                }, delay),
              );
            switch (spec.behavior) {
              case 'signals':
                for (let i = 0; i < spec.signalCount; i++) expected.push(tag(i).summary);
                return {
                  organ: spec.organ,
                  collect: () => later(() => Array.from({ length: spec.signalCount }, (_, i) => tag(i))),
                };
              case 'non-array':
                return {
                  organ: spec.organ,
                  collect: (() => later(() => undefined)) as unknown as SignalProvider['collect'],
                };
              case 'reject':
                if (spec.organ === 'registry') expected.push('FALLBACK');
                return {
                  organ: spec.organ,
                  collect: () =>
                    later(() => {
                      throw new Error('boom');
                    }),
                };
              case 'throw-sync':
                if (spec.organ === 'registry') expected.push('FALLBACK');
                return {
                  organ: spec.organ,
                  collect: () => {
                    throw new Error('sync boom');
                  },
                };
              case 'hang':
                if (spec.organ === 'registry') expected.push('FALLBACK');
                return { organ: spec.organ, collect: () => new Promise<Signal[]>(() => {}) };
            }
          });

          const pending = check(ref, ctx, { providers });
          await vi.advanceTimersByTimeAsync(2 * timeoutMs + 1);
          const verdict = await pending;

          const actual = verdict.signals.map((s) => {
            if (s.id === 'net.unreachable') {
              expect(s.organ).toBe('registry');
              expect(s.strength).toBe('strong');
              expect(s.evidence.length).toBeGreaterThanOrEqual(1);
              return 'FALLBACK';
            }
            return s.summary;
          });
          expect(actual).toEqual(expected);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s3a-check, Property 3: Registry failure is never ALLOW
  // **Validates: Requirements 1.6, 5.1, 5.3**
  it('Property 3: a failing registry provider never gives ALLOW; registry.not_found still wins (BLOCK/GHOST)', async () => {
    const failingBehaviorArb = fc.constantFrom<Behavior>('reject', 'throw-sync', 'hang');
    const notFoundProvider = (): SignalProvider => ({
      organ: 'registry',
      collect: async () => [
        {
          id: 'registry.not_found',
          organ: 'registry',
          strength: 'decisive',
          summary: 'fake: package does not exist',
          evidence: [{ label: 'fake', value: '404', source: 'test', observedAt: NOW.toISOString() }],
        },
      ],
    });

    await fc.assert(
      fc.asyncProperty(
        packageRefArb,
        timeoutMsArb,
        failingBehaviorArb,
        providerSpecsArb,
        fc.nat({ max: 8 }),
        fc.boolean(),
        fc.nat({ max: 8 }),
        async (ref, timeoutMs, failing, others, failingAt, withNotFound, notFoundAt) => {
          const providers = others.map(buildProvider);
          providers.splice(
            Math.min(failingAt, providers.length),
            0,
            buildProvider({ organ: 'registry', behavior: failing, signalCount: 0 }),
          );
          if (withNotFound) providers.splice(Math.min(notFoundAt, providers.length), 0, notFoundProvider());

          const ctx = makeCtx(timeoutMs);
          const pending = check(ref, ctx, { providers });
          await vi.advanceTimersByTimeAsync(2 * timeoutMs + 1);
          const verdict = await pending;

          expect(verdict.action).not.toBe('ALLOW');
          if (withNotFound) {
            expect(verdict.action).toBe('BLOCK');
            expect(verdict.diagnosis).toBe('GHOST');
          } else {
            // Other signals may legitimately yield BLOCK before the FOG rule.
            expect(['REVIEW', 'BLOCK']).toContain(verdict.action);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: s3a-check, Property 4: Verdict carries the input package unchanged
  // **Validates: Requirements 1.3**
  it('Property 4: verdict.package equals the input ref, ref is not mutated, verdict equals judge() output', async () => {
    const fullRefArb: fc.Arbitrary<PackageRef> = fc
      .tuple(
        packageRefArb,
        fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
        fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
        fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
        fc.constantFrom<PackageRef['source']>('hook', 'manifest', 'mcp', 'cli', 'web'),
      )
      .map(([base, version, rawCommand, intent, source]) => {
        const ref: PackageRef = { ...base, source };
        if (version !== undefined) ref.version = version;
        if (rawCommand !== undefined) ref.rawCommand = rawCommand;
        if (intent !== undefined) ref.intent = intent;
        return ref;
      });
    const okSpecsArb: fc.Arbitrary<ProviderSpec[]> = fc.array(
      fc.record({
        organ: fc.constantFrom(...ORGANS),
        behavior: fc.constant<Behavior>('signals'),
        signalCount: fc.integer({ min: 0, max: 3 }),
      }),
      { maxLength: 8 },
    );

    await fc.assert(
      fc.asyncProperty(
        fullRefArb,
        timeoutMsArb,
        fc.boolean(),
        fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2040-01-01T00:00:00Z'), noInvalidDate: true }),
        okSpecsArb,
        providerSpecsArb,
        async (ref, timeoutMs, offline, now, okSpecs, mixedSpecs) => {
          const ctx: CheckContext = { now, offline, timeoutMs };
          const snapshot = structuredClone(ref);

          // Mixed behaviors: package, checkedAt and demo still come from the input and ctx.
          const mixed = await runCheck(ref, ctx, mixedSpecs);
          expect(mixed.package).toEqual(snapshot);
          expect(Object.keys(mixed.package).sort()).toEqual(Object.keys(snapshot).sort());
          expect(mixed.checkedAt).toBe(now.toISOString());
          expect(mixed.demo).toBe(offline);

          // No provider fails: the verdict is exactly what judge() returns for their signals.
          const providers = okSpecs.map(buildProvider);
          const signals = (await Promise.all(providers.map((p) => p.collect(ref, ctx)))).flat();
          const verdict = await runCheck(ref, ctx, okSpecs);
          expect(verdict).toEqual(judge(ref, signals, ctx));

          expect(ref).toEqual(snapshot);
          expect(Object.keys(ref).sort()).toEqual(Object.keys(snapshot).sort());
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('check timers (properties)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Feature: s3a-check, Property 5: No timer remains pending after check resolves
  // **Validates: Requirements 1.5, 1.6**
  it('Property 5: no timer remains pending once check has resolved', async () => {
    await fc.assert(
      fc.asyncProperty(packageRefArb, timeoutMsArb, providerSpecsArb, async (ref, timeoutMs, specs) => {
        // Fake providers create no timers of their own (hang = never-resolving promise),
        // so any pending timer here would belong to check().
        await runCheck(ref, makeCtx(timeoutMs), specs);
        expect(vi.getTimerCount()).toBe(0);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
