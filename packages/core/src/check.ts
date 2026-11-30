import { judge } from './judge.js';
import { clockProvider } from './providers/clock.js';
import { eyeProvider } from './providers/eye.js';
import { grimoireProvider } from './providers/grimoire.js';
import { ledgerProvider } from './providers/ledger.js';
import { mediumProvider } from './providers/medium.js';
import { nameProvider } from './providers/name.js';
import { osvProvider } from './providers/osv.js';
import { registryProvider } from './providers/registry.js';
import type { CheckContext, PackageRef, Signal, SignalProvider, Verdict } from './types.js';

export interface CheckOptions {
  providers?: SignalProvider[]; // replaces the default list when present
}

// Contract order: the order signals reach the Judge.
const DEFAULT_PROVIDERS: SignalProvider[] = [
  registryProvider,
  osvProvider,
  nameProvider,
  grimoireProvider,
  ledgerProvider,
  clockProvider,
  mediumProvider,
  eyeProvider,
];

const TIMEOUT = Symbol('timeout');

function unreachableFallback(ref: PackageRef, ctx: CheckContext, why: string): Signal[] {
  return [
    {
      id: 'net.unreachable',
      organ: 'registry',
      strength: 'strong',
      summary: `Could not reach the ${ref.ecosystem} registry to verify ${ref.name}.`,
      evidence: [
        {
          label: 'check failed',
          value: why,
          source: 'check:deadline',
          observedAt: ctx.now.toISOString(),
        },
      ],
    },
  ];
}

// Never rejects. A failed provider yields no signal, except the registry,
// whose failure must surface as net.unreachable so the verdict is never ALLOW.
async function runWithDeadline(
  provider: SignalProvider,
  ref: PackageRef,
  ctx: CheckContext,
): Promise<Signal[]> {
  const onFailure = (why: string): Signal[] =>
    provider.organ === 'registry' ? unreachableFallback(ref, ctx, why) : [];

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), 2 * ctx.timeoutMs);
  });
  try {
    const result = await Promise.race([provider.collect(ref, ctx), deadline]);
    if (result === TIMEOUT) return onFailure('provider timed out');
    return Array.isArray(result) ? result : [];
  } catch {
    return onFailure('provider failed');
  } finally {
    clearTimeout(timer);
  }
}

export async function check(
  ref: PackageRef,
  ctx: CheckContext,
  options?: CheckOptions,
): Promise<Verdict> {
  try {
    const providers = options?.providers ?? DEFAULT_PROVIDERS;
    const perProvider = await Promise.all(providers.map((p) => runWithDeadline(p, ref, ctx)));
    return judge(ref, perProvider.flat(), ctx);
  } catch {
    return judge(ref, unreachableFallback(ref, ctx, 'check failed'), ctx);
  }
}
