import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createSession } from './http.js';
import { isExactVersion } from './registry.js';
import type {
  CheckContext,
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

/** Builds the OSV query body. `version` is only set for an exact version. */
function buildQuery(ref: PackageRef): string {
  const query: { package: { name: string; ecosystem: string }; version?: string } = {
    package: { name: ref.normalizedName, ecosystem: ref.ecosystem === 'npm' ? 'npm' : 'PyPI' },
  };
  const exact = isExactVersion(ref.ecosystem, ref.version);
  if (exact !== undefined) query.version = exact;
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
  const session = createSession(ctx, fetchImpl);
  const res = await session.getJson(OSV_QUERY_URL, { method: 'POST', body: buildQuery(ref) });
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
