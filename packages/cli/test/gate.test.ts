import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION } from '@phantom/core';
import type { Action, CheckContext, Diagnosis, PackageRef, Verdict } from '@phantom/core';
import { DEFAULT_TIMEOUT_MS, runGate } from '../src/gate.js';
import { DEMO_NOW } from '../src/demoBuild.js';
import { formatHookMessage } from '../src/hookMessage.js';

const UNCHECKED_PREFIX = 'Phantom could not check this install';

function verdictFor(ref: PackageRef, action: Action, diagnosis: Diagnosis = 'GHOST'): Verdict {
  return {
    contractVersion: CONTRACT_VERSION,
    package: ref,
    action,
    diagnosis,
    headline: 'Ghost detected: this package does not exist on npm.',
    reasons: [`${ref.name} (npm) does not exist on the registry.`],
    signals: [
      {
        id: 'registry.not_found',
        organ: 'registry',
        strength: 'decisive',
        summary: 'Not found.',
        evidence: [{ label: 'invented by', value: '3/3 models', source: 'seance:2026-11-26', observedAt: '2026-11-26T00:00:00Z' }],
      },
    ],
    seams: [],
    policyVersion: 'test',
    checkedAt: '2026-11-30T00:00:00.000Z',
    demo: true,
  };
}

function stdinFor(command: unknown): string {
  return JSON.stringify({ tool_input: { command } });
}

function checkWith(actions: Record<string, Action>) {
  return vi.fn(async (ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => verdictFor(ref, actions[ref.name] ?? 'ALLOW'));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('runGate: inputs that are not install commands', () => {
  it('lets a non-install command through without calling check', async () => {
    const check = checkWith({});
    expect(await runGate(stdinFor('ls -la'), { check, demo: true })).toEqual({ exitCode: 0, stderr: '' });
    expect(check).not.toHaveBeenCalled();
  });

  it.each([
    ['missing tool_input', JSON.stringify({})],
    ['missing command', JSON.stringify({ tool_input: {} })],
    ['numeric command', stdinFor(42)],
  ])('lets %s through without calling check', async (_name, stdin) => {
    const check = checkWith({});
    expect(await runGate(stdin, { check, demo: true })).toEqual({ exitCode: 0, stderr: '' });
    expect(check).not.toHaveBeenCalled();
  });

  it.each(['{', '', 'not json'])('fails safe on invalid JSON %j', async (stdin) => {
    const check = checkWith({});
    const result = await runGate(stdin, { check, demo: true });
    expect(result.exitCode).toBe(2);
    expect(result.stderr.startsWith(UNCHECKED_PREFIX)).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });
});

describe('runGate: verdicts', () => {
  it('returns exit 0 and empty stderr for one ALLOW verdict', async () => {
    const check = checkWith({ 'alpha-pkg': 'ALLOW' });
    expect(await runGate(stdinFor('npm install alpha-pkg'), { check, demo: true })).toEqual({ exitCode: 0, stderr: '' });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('returns the formatted block message for one BLOCK verdict', async () => {
    const check = checkWith({ 'alpha-pkg': 'BLOCK' });
    const result = await runGate(stdinFor('npm install alpha-pkg'), { check, demo: true });
    const ref = check.mock.calls[0]![0];
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(formatHookMessage(verdictFor(ref, 'BLOCK'), false));
  });

  it('returns exit 2 with the ask-the-user line for one REVIEW verdict', async () => {
    const check = checkWith({ 'alpha-pkg': 'REVIEW' });
    const result = await runGate(stdinFor('npm install alpha-pkg'), { check, demo: true });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('Ask the user before installing');
  });

  it('joins two blocking verdicts with one blank line, in input order', async () => {
    const check = checkWith({ 'alpha-pkg': 'BLOCK', 'beta-pkg': 'REVIEW' });
    const result = await runGate(stdinFor('npm install alpha-pkg beta-pkg'), { check, demo: true });
    const refs = check.mock.calls.map((call) => call[0]);
    const expected = [
      formatHookMessage(verdictFor(refs[0]!, 'BLOCK'), false),
      formatHookMessage(verdictFor(refs[1]!, 'REVIEW'), false),
    ].join('\n\n');
    expect(result).toEqual({ exitCode: 2, stderr: expected });
    expect(result.stderr.indexOf('alpha-pkg')).toBeLessThan(result.stderr.indexOf('beta-pkg'));
  });

  it('omits ALLOW packages from stderr', async () => {
    const check = checkWith({ 'alpha-pkg': 'ALLOW', 'beta-pkg': 'BLOCK' });
    const result = await runGate(stdinFor('npm install alpha-pkg beta-pkg'), { check, demo: true });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).not.toContain('alpha-pkg');
    expect(result.stderr).toContain('beta-pkg');
  });

  it('reports the failing package when check throws for one of two refs, and keeps the other block text', async () => {
    const check = vi.fn(async (ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => {
      if (ref.name === 'alpha-pkg') throw new Error('boom');
      return verdictFor(ref, 'BLOCK');
    });
    const command = 'npm install alpha-pkg beta-pkg';
    const result = await runGate(stdinFor(command), { check, demo: true });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(UNCHECKED_PREFIX);
    expect(result.stderr).toContain('alpha-pkg');
    expect(result.stderr).toContain('PHANTOM IMPORTS · ✗ BLOCK');
    expect(result.stderr).toContain('beta-pkg');
    expect(result.stderr).not.toContain(command);
  });
});

describe('runGate: deadline', () => {
  const hanging = (): Promise<Verdict> => new Promise<Verdict>(() => {});

  it('treats a hanging check as unchecked after deadlineMs', async () => {
    const result = await runGate(stdinFor('npm install alpha-pkg'), { check: hanging, demo: true, deadlineMs: 20 });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(UNCHECKED_PREFIX);
    expect(result.stderr).toContain('alpha-pkg');
  });

  it('leaves no pending timer after a check that resolves', async () => {
    vi.useFakeTimers();
    const check = checkWith({ 'alpha-pkg': 'ALLOW' });
    const result = await runGate(stdinFor('npm install alpha-pkg'), { check, demo: true });
    expect(result.exitCode).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses 3 x DEFAULT_TIMEOUT_MS as the default deadline', async () => {
    vi.useFakeTimers();
    const limit = 3 * DEFAULT_TIMEOUT_MS;
    let settled = false;
    const pending = runGate(stdinFor('npm install alpha-pkg'), { check: hanging, demo: true }).then((r) => {
      settled = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(settled).toBe(true);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(UNCHECKED_PREFIX);
  });
});

describe('runGate: context', () => {
  async function captureContext(demo: boolean): Promise<CheckContext> {
    let captured: CheckContext | undefined;
    const check = async (ref: PackageRef, ctx: CheckContext): Promise<Verdict> => {
      captured = ctx;
      return verdictFor(ref, 'ALLOW', 'LIVING');
    };
    await runGate(stdinFor('npm install alpha-pkg'), { check, demo });
    return captured as CheckContext;
  }

  it('builds the demo context when demo is true', async () => {
    const ctx = await captureContext(true);
    expect(ctx.offline).toBe(true);
    expect(ctx.now).toBe(DEMO_NOW);
    expect(ctx.timeoutMs).toBe(DEFAULT_TIMEOUT_MS);
    expect(ctx.fixturesDir?.replace(/\\/g, '/').endsWith('demo/fixtures')).toBe(true);
  });

  it('builds the live context when demo is false', async () => {
    const before = Date.now();
    const ctx = await captureContext(false);
    expect(ctx.offline).toBe(false);
    expect(ctx.timeoutMs).toBe(DEFAULT_TIMEOUT_MS);
    expect(Math.abs(ctx.now.getTime() - before)).toBeLessThan(5000);
  });
});

describe('source-text and import safety', () => {
  const read = (name: string): string =>
    readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
  const gateSrc = read('gate.ts');
  const hookSrc = read('hook.ts');
  const indexSrc = read('index.ts');

  it('gate.ts and hook.ts define no local contract types', () => {
    for (const src of [gateSrc, hookSrc]) {
      expect(src).not.toMatch(/interface\s+PackageRef\b/);
      expect(src).not.toMatch(/interface\s+Verdict\b/);
      expect(src).not.toMatch(/interface\s+CheckContext\b/);
    }
  });

  it('index.ts no longer defines formatHookMessage', () => {
    expect(indexSrc).not.toMatch(/function\s+formatHookMessage/);
  });

  it('hook.ts has no judge call and no provider imports', () => {
    expect(hookSrc).not.toContain('judge(');
    expect(hookSrc).not.toMatch(/from\s+['"][^'"]*providers?\//);
    expect(hookSrc).not.toMatch(/Provider\b/);
  });

  it('gate.ts does not touch process stdio, env or exitCode', () => {
    for (const token of ['process.stdin', 'process.stdout', 'process.stderr', 'process.env', 'process.exitCode']) {
      expect(gateSrc).not.toContain(token);
    }
  });

  it('gate.ts defines no demo date of its own', () => {
    expect(gateSrc).toContain("from './demoBuild.js'");
    expect(gateSrc).not.toMatch(/new Date\(\s*['"`\d]/);
    expect(gateSrc).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('importing gate.ts and hook.ts reads no stdin and sets no exitCode', async () => {
    const before = process.exitCode;
    const stdinSpy = vi.spyOn(process.stdin, 'on');
    const readSpy = vi.spyOn(process.stdin, 'read');
    vi.resetModules();
    await import('../src/gate.js');
    await import('../src/hook.js');
    expect(stdinSpy).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(before);
    stdinSpy.mockRestore();
    readSpy.mockRestore();
  });
});
