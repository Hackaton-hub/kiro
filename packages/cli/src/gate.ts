import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseInstallCommand } from '@phantom/core';
import type { CheckContext, PackageRef, Verdict } from '@phantom/core';
import { formatHookMessage } from './hookMessage.js';
import { DEMO_NOW } from './demoBuild.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const UNCHECKED_PREFIX = 'Phantom could not check this install';

// Mirrors the CLI default per-provider timeout. The CLI has no exported constant
// (index.ts and demoBuild.ts hard-code 4000), and the CLI is left untouched.
export const DEFAULT_TIMEOUT_MS = 4000;

export interface GateDeps {
  check: (ref: PackageRef, ctx: CheckContext) => Promise<Verdict>;
  demo: boolean;
  deadlineMs?: number; // default 3 x ctx.timeoutMs of the built context
}

export interface GateResult {
  exitCode: 0 | 2;
  stderr: string;
}

function buildContext(demo: boolean): CheckContext {
  return demo
    ? {
        now: DEMO_NOW,
        offline: true,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        fixturesDir: resolve(REPO_ROOT, 'demo/fixtures'),
      }
    : { now: new Date(), offline: false, timeoutMs: DEFAULT_TIMEOUT_MS };
}

// Races one check against the gate deadline. The timer is cleared as soon as check settles.
async function checkWithDeadline(
  check: GateDeps['check'],
  ref: PackageRef,
  ctx: CheckContext,
  deadlineMs: number,
): Promise<Verdict> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('gate deadline exceeded')), deadlineMs);
  });
  try {
    // The wrapper turns a synchronous throw from check into a rejection.
    return await Promise.race([Promise.resolve().then(() => check(ref, ctx)), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

type Extracted =
  | { kind: 'invalid-json' }
  | { kind: 'no-command' }
  | { kind: 'command'; command: string };

function extractCommand(stdinText: string): Extracted {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdinText);
  } catch {
    return { kind: 'invalid-json' };
  }
  const command = (parsed as { tool_input?: { command?: unknown } } | null)?.tool_input?.command;
  return typeof command === 'string' ? { kind: 'command', command } : { kind: 'no-command' };
}

// Package names come from an untrusted command line: drop control characters (ESC included).
function safeLabel(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

function uncheckedForRef(ref: PackageRef): string {
  return `${UNCHECKED_PREFIX}: ${safeLabel(ref.name)} (${safeLabel(ref.ecosystem)}). Do not install it until it can be verified.`;
}

const UNCHECKED_GENERIC = `${UNCHECKED_PREFIX}. Do not run it until it can be verified.`;

export async function runGate(stdinText: string, deps: GateDeps): Promise<GateResult> {
  try {
    const extracted = extractCommand(stdinText);
    if (extracted.kind === 'invalid-json') {
      return { exitCode: 2, stderr: `${UNCHECKED_PREFIX}: the hook input was not valid JSON.` };
    }
    if (extracted.kind === 'no-command') return { exitCode: 0, stderr: '' };

    const refs = parseInstallCommand(extracted.command, 'hook');
    if (refs.length === 0) return { exitCode: 0, stderr: '' };

    const ctx = buildContext(deps.demo);
    const deadlineMs = deps.deadlineMs ?? 3 * ctx.timeoutMs;
    const settled = await Promise.allSettled(
      refs.map((ref) => checkWithDeadline(deps.check, ref, ctx, deadlineMs)),
    );

    const blocks: string[] = [];
    settled.forEach((outcome, index) => {
      if (outcome.status === 'rejected') {
        blocks.push(uncheckedForRef(refs[index] as PackageRef));
      } else if (outcome.value.action !== 'ALLOW') {
        blocks.push(formatHookMessage(outcome.value, false));
      }
    });

    return blocks.length > 0
      ? { exitCode: 2, stderr: blocks.join('\n\n') }
      : { exitCode: 0, stderr: '' };
  } catch {
    return { exitCode: 2, stderr: UNCHECKED_GENERIC };
  }
}
