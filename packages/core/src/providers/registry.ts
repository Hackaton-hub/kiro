import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createSession } from './http.js';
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

const YOUNG_DAYS = 30;
const LOW_DOWNLOADS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RegistryResponse {
  status: number;
  body: unknown;
  weeklyDownloads?: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function makeSignal(
  id: SignalId,
  strength: Strength,
  summary: string,
  label: string,
  value: string,
  source: string,
  now: Date,
): Signal {
  const evidence: Evidence = { label, value, source, observedAt: now.toISOString() };
  return { id, organ: 'registry', strength, summary, evidence: [evidence] };
}

/**
 * Returns the bare version when `version` designates exactly one release,
 * or undefined for an absent version or a range.
 * npm: no operator. PyPI: `==X` or `===X`.
 */
export function isExactVersion(ecosystem: Ecosystem, version?: string): string | undefined {
  if (version === undefined) return undefined;
  const v = version.trim();
  if (v === '') return undefined;
  if (ecosystem === 'pypi') {
    const m = /^===?\s*([^\s,=<>~^!*]+)$/.exec(v);
    if (m) return m[1];
    return /^[0-9A-Za-z][^\s,=<>~^!*]*$/.test(v) ? v : undefined;
  }
  // npm: reject ranges, wildcards, tags with operators, alternations.
  return /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(v) ? v.replace(/^v/, '') : undefined;
}

export function registryFixturePath(dir: string, ref: PackageRef): string {
  return path.join(dir, 'registry', `${ref.ecosystem}__${encodeURIComponent(ref.normalizedName)}.json`);
}

// PEP 440 public and local version, case-insensitive (same grammar as `packaging`).
const PEP440 =
  /^v?(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(alpha|beta|preview|pre|rc|a|b|c)[-_.]?(\d+)?)?(?:-(\d+)|[-_.]?(post|rev|r)[-_.]?(\d+)?)?(?:[-_.]?(dev)[-_.]?(\d+)?)?(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?$/i;
const PRE_LABEL: Record<string, string> = { alpha: 'a', a: 'a', beta: 'b', b: 'b', c: 'rc', rc: 'rc', pre: 'rc', preview: 'rc' };

// Digits as a string, so long numbers never lose precision.
function num(digits: string | undefined): string {
  return (digits ?? '0').replace(/^0+(?=\d)/, '');
}

/**
 * Canonical PEP 440 form, or undefined when `version` is not PEP 440.
 * Trailing zeros of the release are dropped (2.31.0 == 2.31); epoch, pre, post,
 * dev and local stay significant.
 */
function pep440Key(version: string): string | undefined {
  const m = PEP440.exec(version.trim());
  if (!m) return undefined;
  const [, epoch, release = '', pre, preN, postDash, post, postN, dev, devN, local] = m;
  const parts = release.split('.').map(num);
  while (parts.length > 1 && parts[parts.length - 1] === '0') parts.pop();
  let key = `${num(epoch)}!${parts.join('.')}`;
  if (pre) key += `${PRE_LABEL[pre.toLowerCase()] ?? pre}${num(preN)}`;
  if (postDash !== undefined) key += `.post${num(postDash)}`;
  else if (post) key += `.post${num(postN)}`;
  if (dev) key += `.dev${num(devN)}`;
  if (local) key += `+${local.toLowerCase().split(/[-_.]/).map((s) => (/^\d+$/.test(s) ? num(s) : s)).join('.')}`;
  return key;
}

/**
 * Exact PyPI version as the registry check sees it. Unlike `isExactVersion`
 * (shared with OSV), it also accepts an epoch (`==1!2.0`) and reports `===`.
 */
function pypiExact(version?: string): { value: string; strict: boolean } | undefined {
  const shared = isExactVersion('pypi', version);
  const v = (version ?? '').trim();
  const strict = v.startsWith('===');
  if (shared !== undefined) return { value: shared, strict };
  const m = /^(?:===?\s*)?(\d+![^\s,=<>~^!*]+)$/.exec(v);
  return m?.[1] === undefined ? undefined : { value: m[1], strict };
}

function exactVersion(ref: PackageRef): { value: string; strict: boolean } | undefined {
  if (ref.ecosystem === 'pypi') return pypiExact(ref.version);
  const value = isExactVersion(ref.ecosystem, ref.version);
  return value === undefined ? undefined : { value, strict: true };
}

function versionExists(ref: PackageRef, body: Record<string, unknown>, exact: { value: string; strict: boolean }): boolean {
  const table = ref.ecosystem === 'npm' ? body.versions : body.releases;
  if (!isRecord(table)) return false;
  if (Object.prototype.hasOwnProperty.call(table, exact.value)) return true;
  // npm and `===` compare strings; unrecognized PyPI text keeps that comparison too.
  if (exact.strict) return false;
  const wanted = pep440Key(exact.value);
  return wanted !== undefined && Object.keys(table).some((k) => pep440Key(k) === wanted);
}

function creationDate(ref: PackageRef, body: Record<string, unknown>): string | undefined {
  if (ref.ecosystem === 'npm') {
    const time = body.time;
    return isRecord(time) && typeof time.created === 'string' ? time.created : undefined;
  }
  const releases = body.releases;
  if (!isRecord(releases)) return undefined;
  let earliest: number | undefined;
  let earliestRaw: string | undefined;
  for (const files of Object.values(releases)) {
    if (!Array.isArray(files)) continue;
    for (const f of files) {
      if (!isRecord(f) || typeof f.upload_time_iso_8601 !== 'string') continue;
      const t = Date.parse(f.upload_time_iso_8601);
      if (Number.isNaN(t)) continue;
      if (earliest === undefined || t < earliest) {
        earliest = t;
        earliestRaw = f.upload_time_iso_8601;
      }
    }
  }
  return earliestRaw;
}

function unreachable(ref: PackageRef, now: Date, source: string, why: string): Signal {
  return makeSignal(
    'net.unreachable',
    'strong',
    `Could not reach the ${ref.ecosystem} registry to verify ${ref.name}.`,
    'check failed',
    why,
    source,
    now,
  );
}

/**
 * Pure rules over a parsed registry response, shared by live and offline paths.
 * `downloadsSource` is the evidence source of the downloads figure (defaults to `source`).
 */
export function evaluateRegistry(
  ref: PackageRef,
  resp: RegistryResponse,
  now: Date,
  source: string,
  downloadsSource: string = source,
): Signal[] {
  if (resp.status === 404) {
    return [
      makeSignal(
        'registry.not_found',
        'decisive',
        `${ref.name} does not exist on ${ref.ecosystem}.`,
        'registry status',
        '404 not found',
        source,
        now,
      ),
    ];
  }
  if (resp.status !== 200 || !isRecord(resp.body)) {
    return [unreachable(ref, now, source, `unexpected response (status ${resp.status})`)];
  }

  const body = resp.body;
  const signals: Signal[] = [];

  const exact = exactVersion(ref);
  if (exact !== undefined && !versionExists(ref, body, exact)) {
    signals.push(
      makeSignal(
        'registry.version_missing',
        'strong',
        `Version ${exact.value} of ${ref.name} does not exist on ${ref.ecosystem}.`,
        'missing version',
        exact.value,
        source,
        now,
      ),
    );
  }

  const created = creationDate(ref, body);
  if (created !== undefined) {
    const t = Date.parse(created);
    if (!Number.isNaN(t) && t > now.getTime() - YOUNG_DAYS * DAY_MS) {
      signals.push(
        makeSignal(
          'registry.young',
          'weak',
          `${ref.name} was first published less than ${YOUNG_DAYS} days ago.`,
          'first published',
          created,
          source,
          now,
        ),
      );
    }
  }

  const dl = resp.weeklyDownloads;
  if (ref.ecosystem === 'npm' && typeof dl === 'number' && Number.isFinite(dl) && dl < LOW_DOWNLOADS) {
    signals.push(
      makeSignal(
        'registry.low_downloads',
        'weak',
        `${ref.name} has fewer than ${LOW_DOWNLOADS} downloads per week.`,
        'weekly downloads',
        String(dl),
        downloadsSource,
        now,
      ),
    );
  }

  return signals;
}

function npmName(ref: PackageRef): string {
  return ref.normalizedName.replace(/\//g, '%2F');
}

function registryUrl(ref: PackageRef): string {
  return ref.ecosystem === 'npm'
    ? `https://registry.npmjs.org/${npmName(ref)}`
    : `https://pypi.org/pypi/${encodeURIComponent(ref.normalizedName)}/json`;
}

function downloadsUrl(ref: PackageRef): string {
  return `https://api.npmjs.org/downloads/point/last-week/${npmName(ref)}`;
}

async function collectOffline(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
  const fallback = (source: string, why: string): Signal[] => [unreachable(ref, ctx.now, source, why)];
  if (!ctx.fixturesDir) return fallback('fixtures:registry', 'no fixtures directory');
  const file = registryFixturePath(ctx.fixturesDir, ref);
  const source = `fixtures:registry/${path.basename(file)}`;
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback(source, 'fixture missing or unreadable');
  }
  if (!isRecord(raw) || typeof raw.status !== 'number') {
    return fallback(source, 'fixture unreadable');
  }
  const weeklyDownloads = typeof raw.weeklyDownloads === 'number' ? raw.weeklyDownloads : undefined;
  return evaluateRegistry(ref, { status: raw.status, body: raw.body, weeklyDownloads }, ctx.now, source);
}

async function collectOnline(ref: PackageRef, ctx: CheckContext, fetchImpl: typeof fetch): Promise<Signal[]> {
  const session = createSession(ctx, fetchImpl);
  const url = registryUrl(ref);
  const main = await session.getJson(url);

  let weeklyDownloads: number | undefined;
  const dlUrl = downloadsUrl(ref);
  if (ref.ecosystem === 'npm' && main.status === 200) {
    try {
      const dl = await session.getJson(dlUrl);
      if (dl.status === 200 && isRecord(dl.body) && typeof dl.body.downloads === 'number') {
        weeklyDownloads = dl.body.downloads;
      }
    } catch {
      // A failed downloads call only drops low_downloads.
    }
  }
  return evaluateRegistry(ref, { status: main.status, body: main.body, weeklyDownloads }, ctx.now, url, dlUrl);
}

export function createRegistryProvider(options?: { fetchImpl?: typeof fetch }): SignalProvider {
  return {
    organ: 'registry',
    async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
      try {
        if (ctx.offline) return await collectOffline(ref, ctx);
        const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
        return await collectOnline(ref, ctx, fetchImpl);
      } catch {
        let source = 'registry';
        try {
          source = ctx.offline ? 'fixtures:registry' : registryUrl(ref);
        } catch {
          // keep the generic source
        }
        return [unreachable(ref, ctx.now, source, 'request failed')];
      }
    },
  };
}

export const registryProvider: SignalProvider = createRegistryProvider();
