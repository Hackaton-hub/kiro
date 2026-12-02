import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inferKind, normalize, parseManifest, ecosystemOf, MANIFEST_KINDS } from '@phantom/core';
import type { Action, CheckContext, PackageRef, Verdict } from '@phantom/core';
import { DEMO_NOW } from './demoBuild.js';
import { actionIcon, clean, formatHookMessage } from './hookMessage.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

export const SCAN_USAGE = 'Usage: phantom scan <package.json|requirements.txt|pyproject.toml> [--json] [--demo] [--fixtures <folder>] [--now <iso>]';
export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const MAX_DEPENDENCIES = 100;
const CONCURRENCY = 4;
const TIMEOUT_MS = 4000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export interface ScanArgs {
  path: string;
  json: boolean;
  demo: boolean;
  fixtures?: string;
  now?: Date;
}

/** Exit codes: 0 all ALLOW, 1 at least one REVIEW, 2 at least one BLOCK, 3 usage error. */
export type ScanExitCode = 0 | 1 | 2 | 3;

export interface ScanResult {
  exitCode: ScanExitCode;
  stdout: string;
  stderr: string;
}

export interface ScanDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  readFile?: (path: string) => Promise<string>;
  color?: boolean;
}

/** Pure argument parser for `phantom scan`. A leading `scan` word is accepted and ignored. */
export function parseScanArgs(argv: string[]): ScanArgs | { error: string } {
  const args = argv[0] === 'scan' ? argv.slice(1) : argv;
  const positional: string[] = [];
  let json = false;
  let demo = false;
  let fixtures: string | undefined;
  let nowText: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === '--json') json = true;
    else if (arg === '--demo') demo = true;
    else if (arg === '--fixtures' || arg === '--now' || arg.startsWith('--fixtures=') || arg.startsWith('--now=')) {
      const name = arg.startsWith('--fixtures') ? '--fixtures' : '--now';
      let value: string | undefined;
      if (arg.includes('=')) value = arg.slice(arg.indexOf('=') + 1);
      else {
        value = args[i + 1];
        i += 1;
      }
      if (value === undefined || value === '' || value.startsWith('--')) return { error: `Option ${name} needs a value.` };
      if (name === '--fixtures') fixtures = value;
      else nowText = value;
    } else if (arg.startsWith('-') && arg.length > 1) return { error: `Unknown option ${arg}.` };
    else positional.push(arg);
  }

  const [path, ...extra] = positional;
  if (path === undefined || path.trim() === '') return { error: 'Manifest path is missing.' };
  if (extra.length > 0) return { error: 'Only one manifest path is allowed.' };

  let now: Date | undefined;
  if (nowText !== undefined) {
    now = new Date(nowText);
    if (!ISO_DATE.test(nowText) || Number.isNaN(now.getTime())) return { error: '--now must be an ISO date.' };
  }
  const parsed: ScanArgs = { path: path.trim(), json, demo };
  if (fixtures !== undefined) parsed.fixtures = fixtures;
  if (now !== undefined) parsed.now = now;
  return parsed;
}

async function defaultReadFile(path: string): Promise<string> {
  const full = resolve(path);
  const info = await stat(full);
  if (!info.isFile()) throw new Error('not a file');
  if (info.size > MAX_MANIFEST_BYTES) throw new Error('too large');
  return readFile(full, 'utf8');
}

// Same context rules as the Kiro gate: demo mode is offline, on frozen fixtures, at a fixed date.
function buildScanContext(args: ScanArgs): CheckContext {
  const ctx: CheckContext = {
    now: args.now ?? (args.demo ? DEMO_NOW : new Date()),
    offline: args.demo,
    timeoutMs: TIMEOUT_MS,
  };
  const fixturesDir = args.fixtures ?? (args.demo ? resolve(REPO_ROOT, 'demo/fixtures') : undefined);
  if (fixturesDir !== undefined) ctx.fixturesDir = fixturesDir;
  return ctx;
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

type Outcome = { ref: PackageRef; verdict: Verdict } | { ref: PackageRef; verdict?: undefined };

const fail = (message: string): ScanResult => ({ exitCode: 3, stdout: '', stderr: `${message}\n${SCAN_USAGE}\n` });
const RANK: Record<Action, number> = { ALLOW: 0, REVIEW: 1, BLOCK: 2 };

function summaryLine(outcome: Outcome): string {
  const name = clean(outcome.ref.name);
  if (outcome.verdict === undefined) return `✗ UNCHECKED  ${'Fog'.padEnd(9)}  ${name}`;
  const { action, diagnosis } = outcome.verdict;
  const label = `${diagnosis.charAt(0)}${diagnosis.slice(1).toLowerCase()}`;
  return `${actionIcon(action)} ${action.padEnd(9)}  ${label.padEnd(9)}  ${name}`;
}

/** Scans one manifest. Pure apart from the injected check and readFile; never throws. */
export async function runScan(args: ScanArgs, deps: ScanDeps): Promise<ScanResult> {
  try {
    const kind = inferKind(args.path);
    if (kind === undefined) {
      return fail(`Cannot tell the manifest kind from the file name. Use one of: ${MANIFEST_KINDS.join(', ')}.`);
    }
    let content: string;
    try {
      content = await (deps.readFile ?? defaultReadFile)(args.path);
    } catch {
      return fail(`Cannot read ${clean(args.path)}: the file is missing, not a file, unreadable or larger than 1 MiB.`);
    }
    const manifest = parseManifest(content, kind);
    if (!manifest.ok) return fail(manifest.error);
    if (manifest.entries.length > MAX_DEPENDENCIES) {
      return fail(`Too many dependencies (${manifest.entries.length}): the limit is ${MAX_DEPENDENCIES} per scan.`);
    }

    const ecosystem = ecosystemOf(kind);
    const refs: PackageRef[] = [];
    for (const entry of manifest.entries) {
      const normalizedName = normalize(ecosystem, entry.name);
      if (normalizedName === '' || (normalizedName.startsWith('@') && !normalizedName.includes('/'))) {
        return fail(`Invalid dependency name "${clean(entry.name).slice(0, 80)}".`);
      }
      const ref: PackageRef = { ecosystem, name: entry.name, normalizedName, source: 'manifest' };
      if (entry.version !== undefined) ref.version = entry.version;
      refs.push(ref);
    }

    const ctx = buildScanContext(args);
    const outcomes = await mapLimited(refs, CONCURRENCY, async (ref): Promise<Outcome> => {
      try {
        return { ref, verdict: await deps.check(ref, ctx) };
      } catch {
        return { ref }; // fail-safe: a check that failed is never ALLOW
      }
    });

    let worst = 0;
    const errors: string[] = [];
    for (const outcome of outcomes) {
      if (outcome.verdict === undefined) {
        worst = 2;
        errors.push(`Phantom could not check ${clean(outcome.ref.name)}. Do not install it until it can be verified.`);
      } else {
        worst = Math.max(worst, RANK[outcome.verdict.action]);
      }
    }
    for (const skipped of manifest.skipped) {
      errors.push(`Skipped, not checked: ${clean(skipped.name)} (${clean(skipped.reason)}).`);
    }

    const verdicts = outcomes.flatMap((o) => (o.verdict === undefined ? [] : [o.verdict]));
    let stdout: string;
    if (args.json) {
      stdout = `${JSON.stringify(verdicts)}\n`;
    } else if (outcomes.length === 0) {
      stdout = 'No dependencies to check.\n';
    } else {
      const lines = outcomes.map(summaryLine);
      const details = verdicts
        .filter((v) => v.action !== 'ALLOW')
        .map((v) => formatHookMessage(v, deps.color ?? false));
      stdout = `${[lines.join('\n'), ...details].join('\n\n')}\n`;
    }
    return {
      exitCode: worst as 0 | 1 | 2,
      stdout,
      stderr: errors.length > 0 ? `${errors.join('\n')}\n` : '',
    };
  } catch {
    return fail('Unexpected error while scanning the manifest.');
  }
}
