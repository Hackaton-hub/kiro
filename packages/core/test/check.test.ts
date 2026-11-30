import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { check } from '../src/check.js';
import { check as checkFromIndex } from '../src/index.js';
import type { CheckContext, Organ, PackageRef, Signal, SignalId, SignalProvider } from '../src/types.js';

// The default provider list is built at import time, so the eight real
// providers are replaced by stubs that never touch the network.
const stubs = vi.hoisted(() => {
  const calls: string[] = [];
  const make = (organ: string, id: string) => ({
    organ,
    collect: (_ref: unknown, ctx: { now: Date }) => {
      calls.push(organ);
      return Promise.resolve([
        {
          id,
          organ,
          strength: 'weak',
          summary: `stub ${organ}`,
          evidence: [{ label: 'stub', value: organ, source: 'test', observedAt: ctx.now.toISOString() }],
        },
      ]);
    },
  });
  return { calls, make };
});

vi.mock('../src/providers/registry.js', () => ({ registryProvider: stubs.make('registry', 'registry.young') }));
vi.mock('../src/providers/osv.js', () => ({ osvProvider: stubs.make('osv', 'osv.vulnerability') }));
vi.mock('../src/providers/name.js', () => ({ nameProvider: stubs.make('name', 'name.lookalike') }));
vi.mock('../src/providers/grimoire.js', () => ({ grimoireProvider: stubs.make('grimoire', 'grimoire.known_ghost') }));
vi.mock('../src/providers/ledger.js', () => ({
  ledgerProvider: stubs.make('ledger', 'ledger.absent_then_published'),
}));
vi.mock('../src/providers/clock.js', () => ({ clockProvider: stubs.make('clock', 'clock.born_after_cutoff') }));
vi.mock('../src/providers/medium.js', () => ({ mediumProvider: stubs.make('medium', 'medium.incoherent') }));
vi.mock('../src/providers/eye.js', () => ({ eyeProvider: stubs.make('eye', 'eye.network') }));

const ref: PackageRef = { ecosystem: 'npm', name: 'left-pad', normalizedName: 'left-pad', source: 'cli' };
const ctx: CheckContext = { now: new Date('2026-11-26T10:00:00Z'), offline: true, timeoutMs: 50 };

function fakeSignal(organ: Organ, id: SignalId): Signal {
  return {
    id,
    organ,
    strength: 'weak',
    summary: `fake ${id}`,
    evidence: [{ label: 'fake', value: id, source: 'test', observedAt: ctx.now.toISOString() }],
  };
}

function fakeProvider(organ: Organ, id: SignalId): SignalProvider {
  return { organ, collect: async () => [fakeSignal(organ, id)] };
}

const rejecting = (organ: Organ): SignalProvider => ({
  organ,
  collect: () => Promise.reject(new Error('boom')),
});

const hanging = (organ: Organ): SignalProvider => ({
  organ,
  collect: () => new Promise<Signal[]>(() => {}),
});

describe('check', () => {
  beforeEach(() => {
    stubs.calls.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('never returns ALLOW when computing the provider list throws', async () => {
    const options = {
      get providers(): never {
        throw new Error('boom');
      },
    };
    const v = await check(ref, ctx, options);
    expect(v.action).not.toBe('ALLOW');
    expect(v.action).toBe('REVIEW');
    expect(v.diagnosis).toBe('FOG');
  });

  it('is exported from the package index', () => {
    expect(checkFromIndex).toBe(check);
  });

  it('runs the default providers in contract order', async () => {
    const v = await check(ref, ctx);
    expect(v.signals.map((s) => s.organ)).toEqual([
      'registry',
      'osv',
      'name',
      'grimoire',
      'ledger',
      'clock',
      'medium',
      'eye',
    ]);
    expect(v.signals.map((s) => s.id)).toEqual([
      'registry.young',
      'osv.vulnerability',
      'name.lookalike',
      'grimoire.known_ghost',
      'ledger.absent_then_published',
      'clock.born_after_cutoff',
      'medium.incoherent',
      'eye.network',
    ]);
  });

  it('uses options.providers in place of the default list', async () => {
    const custom = [fakeProvider('name', 'name.lookalike'), fakeProvider('eye', 'eye.network')];
    const v = await check(ref, ctx, { providers: custom });
    expect(v.signals.map((s) => s.id)).toEqual(['name.lookalike', 'eye.network']);
    expect(stubs.calls).toEqual([]);
  });

  it('uses an empty options.providers list as-is, without falling back to the defaults', async () => {
    const v = await check(ref, ctx, { providers: [] });
    expect(v.signals).toEqual([]);
    expect(stubs.calls).toEqual([]);
  });

  it('keeps list order even when a provider settles later than the next one', async () => {
    vi.useFakeTimers();
    const slow: SignalProvider = {
      organ: 'name',
      collect: () =>
        new Promise<Signal[]>((resolve) => setTimeout(() => resolve([fakeSignal('name', 'name.lookalike')]), 20)),
    };
    const pending = check(ref, ctx, { providers: [slow, fakeProvider('eye', 'eye.network')] });
    await vi.advanceTimersByTimeAsync(20);
    const v = await pending;
    expect(v.signals.map((s) => s.id)).toEqual(['name.lookalike', 'eye.network']);
  });

  it('replaces a rejecting registry provider with a strong net.unreachable signal', async () => {
    const v = await check(ref, ctx, { providers: [rejecting('registry')] });
    expect(v.signals).toHaveLength(1);
    const [signal] = v.signals;
    expect(signal?.id).toBe('net.unreachable');
    expect(signal?.organ).toBe('registry');
    expect(signal?.strength).toBe('strong');
    expect(signal?.evidence.length).toBeGreaterThanOrEqual(1);
    expect(v.action).not.toBe('ALLOW');
  });

  it('replaces a registry provider that misses the deadline with net.unreachable', async () => {
    vi.useFakeTimers();
    const pending = check(ref, ctx, { providers: [hanging('registry'), fakeProvider('name', 'name.lookalike')] });
    await vi.advanceTimersByTimeAsync(2 * ctx.timeoutMs);
    const v = await pending;
    expect(v.signals.map((s) => s.id)).toEqual(['net.unreachable', 'name.lookalike']);
    expect(v.signals[0]?.strength).toBe('strong');
    expect(v.signals[0]?.evidence.length).toBeGreaterThanOrEqual(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives no signal for a rejecting non-registry provider and keeps the others', async () => {
    const v = await check(ref, ctx, {
      providers: [rejecting('osv'), fakeProvider('name', 'name.lookalike')],
    });
    expect(v.signals.map((s) => s.id)).toEqual(['name.lookalike']);
  });

  it('gives no signal for a non-registry provider that misses the deadline', async () => {
    vi.useFakeTimers();
    const pending = check(ref, ctx, { providers: [hanging('eye'), fakeProvider('name', 'name.lookalike')] });
    await vi.advanceTimersByTimeAsync(2 * ctx.timeoutMs);
    const v = await pending;
    expect(v.signals.map((s) => s.id)).toEqual(['name.lookalike']);
  });
});
