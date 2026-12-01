import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createSession } from './http.js';
import { isExactVersion } from './registry.js';
import type {
  CheckContext,
  Ecosystem,
  Evidence,
  PackageRef,
  Signal,
  SignalId,
  SignalProvider,
  Strength,
} from '../types.js';

const OSV_QUERY_URL = 'https://api.osv.dev/v1/query';
const MALWARE_PREFIX = 'MAL-';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function makeSignal(
  id: SignalId,
  strength: Strength,
  summary: string,
  evidence: Evidence,
): Signal {
  return { id, organ: 'osv', strength, summary, evidence: [evidence] };
}

export function osvFixturePath(dir: string, ref: PackageRef): string {
  return path.join(dir, 'osv', `${ref.ecosystem}__${encodeURIComponent(ref.normalizedName)}.json`);
}

function nonEmptyString(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Picks the version to send to OSV from a registry document.
 * Known limit: a range such as `^1.2.0` uses the latest published version, not the highest
 * version matching the range. Resolving ranges would need semver resolution and more registry
 * data; we accept one extra GET and keep the provider simple.
 */
export function resolveLatestVersion(
  ecosystem: Ecosystem,
  ref: Pick<PackageRef, 'version'>,
  body: unknown,
): string | undefined {
  if (!isRecord(body)) return undefined;
  if (ecosystem === 'npm') {
    const tags = body['dist-tags'];
    if (!isRecord(tags)) return undefined;
    const wanted = nonEmptyString(ref.version);
    const tagged = wanted !== undefined && Object.hasOwn(tags, wanted) ? nonEmptyString(tags[wanted]) : undefined;
    return tagged ?? nonEmptyString(tags.latest);
  }
  const info = body.info;
  return isRecord(info) ? nonEmptyString(info.version) : undefined;
}

/** Time left before `deadline` (epoch ms); never negative. */
export function remainingMs(deadline: number, nowMs: number): number {
  return Math.max(0, deadline - nowMs);
}

/**
 * Registry document URL used to find the latest version. `ref.normalizedName` is already the
 * output of the single `normalize` function, so no other normalizer is used here.
 */
function latestVersionUrl(ref: PackageRef): string {
  if (ref.ecosystem === 'npm') {
    return `https://registry.npmjs.org/${ref.normalizedName.replace(/\//g, '%2F')}`;
  }
  return `https://pypi.org/pypi/${encodeURIComponent(ref.normalizedName)}/json`;
}

/**
 * Fetches the registry document and resolves a version. Never throws: returns undefined when
 * the budget is spent, the status is not 200, or anything fails.
 */
export async function tryResolve(
  ref: PackageRef,
  ctx: CheckContext,
  fetchImpl: typeof fetch,
  deadline: number,
): Promise<string | undefined> {
  try {
    const budget = remainingMs(deadline, Date.now());
    if (budget <= 0) return undefined;
    const session = createSession({ ...ctx, timeoutMs: budget }, fetchImpl);
    const res = await session.getJson(latestVersionUrl(ref));
    if (res.status !== 200) return undefined;
    return resolveLatestVersion(ref.ecosystem, ref, res.body);
  } catch {
    return undefined;
  }
}

/**
 * Builds the OSV query body. The version is the exact one when present, else the resolved one;
 * the key is absent when neither exists.
 */
export function buildQuery(ref: PackageRef, resolvedVersion?: string): string {
  const query: { package: { name: string; ecosystem: string }; version?: string } = {
    package: { name: ref.normalizedName, ecosystem: ref.ecosystem === 'npm' ? 'npm' : 'PyPI' },
  };
  const version = nonEmptyString(isExactVersion(ref.ecosystem, ref.version) ?? resolvedVersion);
  if (version !== undefined) query.version = version;
  return JSON.stringify(query);
}

/** Collects advisory ids from an OSV response body; ignores malformed entries. */
function advisoryIds(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.vulns)) return [];
  const ids: string[] = [];
  for (const vuln of body.vulns) {
    if (isRecord(vuln) && typeof vuln.id === 'string' && vuln.id.length > 0) ids.push(vuln.id);
  }
  return ids;
}

export function evaluateOsv(ref: PackageRef, body: unknown, now: Date, source: string): Signal[] {
  const ids = advisoryIds(body);
  const observedAt = now.toISOString();
  const malware = ids.filter((id) => id.startsWith(MALWARE_PREFIX));
  const others = ids.filter((id) => !id.startsWith(MALWARE_PREFIX));
  const signals: Signal[] = [];
  if (malware.length > 0) {
    signals.push(
      makeSignal('osv.malware', 'decisive', `${ref.name} is listed as malware in the OSV database.`, {
        label: 'malware advisory',
        value: malware[0] as string,
        source,
        observedAt,
      }),
    );
  }
  if (others.length > 0) {
    signals.push(
      makeSignal('osv.vulnerability', 'strong', `${ref.name} has known vulnerabilities in the OSV database.`, {
        label: 'vulnerability advisory',
        value: others[0] as string,
        source,
        observedAt,
      }),
    );
  }
  return signals;
}

async function collectOffline(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
  if (ctx.fixturesDir === undefined) return [];
  const file = osvFixturePath(ctx.fixturesDir, ref);
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isRecord(parsed) || parsed.status !== 200) return [];
  return evaluateOsv(ref, parsed.body, ctx.now, `fixtures:osv/${path.basename(file)}`);
}

async function collectOnline(
  ref: PackageRef,
  ctx: CheckContext,
  fetchImpl: typeof fetch,
): Promise<Signal[]> {
  // One budget shared by the registry lookup and the OSV query.
  const deadline = Date.now() + ctx.timeoutMs;
  const resolved =
    isExactVersion(ref.ecosystem, ref.version) === undefined
      ? await tryResolve(ref, ctx, fetchImpl, deadline)
      : undefined;
  const remaining = remainingMs(deadline, Date.now());
  if (remaining <= 0) return [];
  const session = createSession({ ...ctx, timeoutMs: remaining }, fetchImpl);
  const res = await session.getJson(OSV_QUERY_URL, { method: 'POST', body: buildQuery(ref, resolved) });
  if (res.status !== 200) return [];
  return evaluateOsv(ref, res.body, ctx.now, OSV_QUERY_URL);
}

export function createOsvProvider(options?: { fetchImpl?: typeof fetch }): SignalProvider {
  return {
    organ: 'osv',
    async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
      try {
        if (ctx.offline) return await collectOffline(ref, ctx);
        return await collectOnline(ref, ctx, options?.fetchImpl ?? globalThis.fetch);
      } catch {
        return [];
      }
    },
  };
}

export const osvProvider: SignalProvider = createOsvProvider();
