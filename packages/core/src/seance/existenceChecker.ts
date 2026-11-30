import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckContext, Ecosystem } from '../types.js';

export interface ExistenceResult {
  exists: boolean;
  /** false when the registry could not be queried; `exists` is then meaningless. */
  verified: boolean;
}

export interface ExistenceCache {
  get(key: string): ExistenceResult | undefined;
  set(key: string, value: ExistenceResult): void;
}

export interface ExistenceOptions {
  fetchImpl?: typeof fetch;
  cache?: ExistenceCache;
}

export const USER_AGENT = 'phantom-imports/0.1 (+https://github.com/Hackaton-hub/kiro; existence check)';

const UNVERIFIED: ExistenceResult = { exists: false, verified: false };

// Shared by default so one harvest never asks the registry twice for the same name.
const defaultCache: ExistenceCache = new Map<string, ExistenceResult>();

function cacheKey(ecosystem: Ecosystem, name: string): string {
  return `${ecosystem}:${name}`;
}

/** Metadata URL only: this never downloads or runs a package. */
export function registryUrl(ecosystem: Ecosystem, normalizedName: string): string {
  return ecosystem === 'npm'
    ? `https://registry.npmjs.org/${encodeURIComponent(normalizedName)}`
    : `https://pypi.org/pypi/${encodeURIComponent(normalizedName)}/json`;
}

/**
 * Offline fixtures live at `<fixturesDir>/registry/<ecosystem>__<name>.json`
 * and carry `{ "status": 200 | 404, ... }`, like the other registry fixtures.
 */
export function fixturePath(fixturesDir: string, ecosystem: Ecosystem, name: string): string {
  const safe = name.replace(/[^a-z0-9._-]/gi, '_').replace(/\.\./g, '_');
  return join(fixturesDir, 'registry', `${ecosystem}__${safe}.json`);
}

function fromStatus(status: unknown): ExistenceResult {
  if (status === 200) return { exists: true, verified: true };
  if (status === 404) return { exists: false, verified: true };
  return UNVERIFIED;
}

async function readFixture(
  ctx: CheckContext,
  ecosystem: Ecosystem,
  name: string,
): Promise<ExistenceResult> {
  if (!ctx.fixturesDir) return UNVERIFIED;
  const raw = await readFile(fixturePath(ctx.fixturesDir, ecosystem, name), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  const status = (parsed as { status?: unknown } | null)?.status;
  return fromStatus(status);
}

async function queryRegistry(
  ctx: CheckContext,
  ecosystem: Ecosystem,
  name: string,
  fetchImpl: typeof fetch,
): Promise<ExistenceResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.timeoutMs);
  try {
    const res = await fetchImpl(registryUrl(ecosystem, name), {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    // Only the status matters; drop the body without reading it.
    void res.body?.cancel().catch(() => undefined);
    return fromStatus(res.status);
  } finally {
    clearTimeout(timer);
  }
}

/** Never throws. Errors, timeouts and unexpected statuses give `verified: false`. */
export async function checkExistence(
  ref: { ecosystem: Ecosystem; normalizedName: string },
  ctx: CheckContext,
  options: ExistenceOptions = {},
): Promise<ExistenceResult> {
  const cache = options.cache ?? defaultCache;
  const key = cacheKey(ref.ecosystem, ref.normalizedName);
  try {
    const cached = cache.get(key);
    if (cached) return cached;

    const result = ctx.offline
      ? await readFixture(ctx, ref.ecosystem, ref.normalizedName)
      : await queryRegistry(ctx, ref.ecosystem, ref.normalizedName, options.fetchImpl ?? fetch);

    // Failures are not cached so a later call can retry.
    if (result.verified) cache.set(key, result);
    return result;
  } catch {
    return UNVERIFIED;
  }
}
