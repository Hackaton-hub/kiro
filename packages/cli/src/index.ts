import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { check, normalize, splitNameAndVersion } from '@phantom/core';
import type { Action, CheckContext, Diagnosis, Ecosystem, PackageRef, Strength, Verdict } from '@phantom/core';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const USAGE = 'Usage: phantom check <npm|pypi> <spec> [--json] [--demo] [--fixtures <folder>] [--now <iso>]';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export interface CheckArgs {
  ecosystem: Ecosystem;
  spec: string;
  json: boolean;
  demo: boolean;
  fixtures?: string;
  now?: Date;
}

/** Pure argument parser for `phantom check`. A leading `check` word is accepted and ignored. */
export function parseCheckArgs(argv: string[]): CheckArgs | { error: string } {
  const args = argv[0] === 'check' ? argv.slice(1) : argv;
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

  const [ecosystem, spec, ...extra] = positional;
  if (ecosystem !== 'npm' && ecosystem !== 'pypi') return { error: 'Ecosystem must be npm or pypi.' };
  if (spec === undefined || spec.trim() === '') return { error: 'Package spec is empty.' };
  if (extra.length > 0) return { error: 'Only one package spec is allowed.' };

  let now: Date | undefined;
  if (nowText !== undefined) {
    now = new Date(nowText);
    if (!ISO_DATE.test(nowText) || Number.isNaN(now.getTime())) return { error: '--now must be an ISO date.' };
  }
  const parsed: CheckArgs = { ecosystem, spec: spec.trim(), json, demo };
  if (fixtures !== undefined) parsed.fixtures = fixtures;
  if (now !== undefined) parsed.now = now;
  return parsed;
}

export function buildCheckRef(ecosystem: Ecosystem, spec: string, source: 'cli'): PackageRef {
  const { name, version } = splitNameAndVersion(spec, ecosystem);
  const ref: PackageRef = { ecosystem, name, normalizedName: normalize(ecosystem, name), source };
  if (version !== undefined) ref.version = version;
  return ref;
}

export function exitCodeFor(action: Action): 0 | 1 | 2 {
  return action === 'ALLOW' ? 0 : action === 'REVIEW' ? 1 : 2;
}

// Design-theme palette as truecolor escapes.
const ACTION_STYLE: Record<Action, { icon: string; rgb: string }> = {
  ALLOW: { icon: '✓', rgb: '110;231;168' },
  REVIEW: { icon: '⚠', rgb: '242;193;78' },
  BLOCK: { icon: '✗', rgb: '255;92;108' },
};
const DIAGNOSIS_RGB: Record<Diagnosis, string> = {
  LIVING: '110;231;168',
  GHOST: '255;92;108',
  POSSESSED: '232;119;46',
  CURSED: '255;92;108',
  FOG: '242;193;78',
};
const STRENGTH_RANK: Record<Strength, number> = { weak: 0, strong: 1, decisive: 2 };

/** Drops control characters so package text cannot inject terminal escapes. */
function clean(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
}

function paint(text: string, rgb: string, color: boolean): string {
  return color ? `\u001b[38;2;${rgb}m${text}\u001b[0m` : text;
}

function evidenceLine(verdict: Verdict): string | undefined {
  let best = verdict.signals[0];
  for (const signal of verdict.signals) {
    if (best === undefined || STRENGTH_RANK[signal.strength] > STRENGTH_RANK[best.strength]) best = signal;
  }
  const item = best?.evidence[0];
  if (item === undefined) return undefined;
  const label = clean(item.label);
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${clean(item.value)} (${clean(item.source)})`;
}

/** Hook message from the design-theme steering: at most 5 lines, colors optional. */
export function formatHookMessage(verdict: Verdict, color: boolean): string {
  const style = ACTION_STYLE[verdict.action];
  const diagnosis = `${verdict.diagnosis.charAt(0)}${verdict.diagnosis.slice(1).toLowerCase()}`;
  const name = clean(verdict.package.name);
  const lines = [
    `PHANTOM IMPORTS · ${paint(`${style.icon} ${verdict.action}`, style.rgb, color)} · ${paint(diagnosis, DIAGNOSIS_RGB[verdict.diagnosis], color)}`,
    clean(verdict.reasons[0] ?? verdict.headline),
  ];
  const evidence = evidenceLine(verdict);
  if (evidence !== undefined) lines.push(evidence);
  const suggestion = verdict.suggestion;
  if (suggestion !== undefined) lines.push(`Did you mean: ${clean(suggestion.name)} ?`);

  if (verdict.action === 'BLOCK') {
    lines.push(
      suggestion !== undefined
        ? `Fix: replace ${name} with ${clean(suggestion.name)}, then retry.`
        : `Fix: do not install ${name}; ask the user for a verified package.`,
    );
  } else if (verdict.action === 'REVIEW') {
    lines.push('Ask the user before installing. To allow: add it to .phantom/allowlist.json.');
  }
  return lines.slice(0, 5).join('\n');
}

/** Runs `phantom check` and returns the exit code. The caller sets `process.exitCode`. */
export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const parsed = parseCheckArgs(argv);
  if ('error' in parsed) {
    process.stderr.write(`${parsed.error} ${USAGE}\n`);
    return 3;
  }
  const ref = buildCheckRef(parsed.ecosystem, parsed.spec, 'cli');
  if (ref.name === '' || ref.normalizedName === '') {
    process.stderr.write(`Package spec is empty. ${USAGE}\n`);
    return 3;
  }
  const ctx: CheckContext = {
    now: parsed.now ?? new Date(),
    offline: parsed.demo,
    timeoutMs: 4000,
    // --fixtures wins over the --demo default.
    fixturesDir: parsed.fixtures ?? (parsed.demo ? resolve(REPO_ROOT, 'demo/fixtures') : undefined),
  };
  const verdict = await check(ref, ctx);
  const noColor = process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '';
  process.stdout.write(parsed.json ? `${JSON.stringify(verdict)}\n` : `${formatHookMessage(verdict, !noColor)}\n`);
  return exitCodeFor(verdict.action);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('index.ts')) {
  main().then((code) => {
    process.exitCode = code;
  });
}
