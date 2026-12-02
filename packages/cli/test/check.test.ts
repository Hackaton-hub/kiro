import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION } from '@phantom/core';
import type { Action, Diagnosis, Verdict } from '@phantom/core';
import { buildCheckRef, exitCodeFor, formatHookMessage, main, parseCheckArgs } from '../src/index.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const FIXTURES = resolve(HERE, '../../../demo/fixtures');
const ESC = '\u001b';

function fakeVerdict(action: Action, diagnosis: Diagnosis, extra: Partial<Verdict> = {}): Verdict {
  return {
    contractVersion: CONTRACT_VERSION,
    package: { ecosystem: 'npm', name: 'ghostly-fake-lib', normalizedName: 'ghostly-fake-lib', source: 'cli' },
    action,
    diagnosis,
    headline: 'Ghost detected: this package does not exist on npm.',
    reasons: ['ghostly-fake-lib (npm) does not exist on the registry.'],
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
    ...extra,
  };
}

describe('parseCheckArgs', () => {
  it('parses npm name@version and the leading check word', () => {
    expect(parseCheckArgs(['check', 'npm', 'left-pad@1.3.0'])).toEqual({
      ecosystem: 'npm',
      spec: 'left-pad@1.3.0',
      json: false,
      demo: false,
    });
  });

  it('parses --json, --demo, --fixtures and --now', () => {
    const parsed = parseCheckArgs(['pypi', 'requests==2.0', '--json', '--demo', '--fixtures', 'x', '--now=2026-11-30T00:00:00Z']);
    expect(parsed).toMatchObject({ ecosystem: 'pypi', json: true, demo: true, fixtures: 'x' });
    expect((parsed as { now: Date }).now.toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  it('keeps --fixtures next to --demo so main can give it precedence', () => {
    expect(parseCheckArgs(['npm', 'a', '--demo', '--fixtures', 'custom'])).toMatchObject({ demo: true, fixtures: 'custom' });
  });

  it.each([
    ['bad ecosystem', ['gem', 'foo']],
    ['missing ecosystem', []],
    ['empty spec', ['npm', '   ']],
    ['missing spec', ['npm']],
    ['invalid --now', ['npm', 'foo', '--now', 'not-a-date']],
    ['unknown option', ['npm', 'foo', '--bogus']],
    ['--fixtures without value', ['npm', 'foo', '--fixtures']],
    ['--now without value', ['npm', 'foo', '--now', '--json']],
  ])('returns an error for %s', (_label, argv) => {
    expect(parseCheckArgs(argv)).toHaveProperty('error');
  });
});

describe('buildCheckRef', () => {
  it('splits an npm spec and normalizes the name with source cli', () => {
    expect(buildCheckRef('npm', 'left-pad@1.3.0', 'cli')).toEqual({
      ecosystem: 'npm',
      name: 'left-pad',
      normalizedName: 'left-pad',
      version: '1.3.0',
      source: 'cli',
    });
  });

  it('splits a pypi spec on == and normalizes the name', () => {
    // splitNameAndVersion keeps the specifier operator for pypi.
    const ref = buildCheckRef('pypi', 'Foo_Bar==2.0', 'cli');
    expect(ref).toMatchObject({ name: 'Foo_Bar', normalizedName: 'foo-bar', version: '==2.0', source: 'cli' });
  });

  it('omits version when the spec has none', () => {
    expect(buildCheckRef('npm', 'left-pad', 'cli')).not.toHaveProperty('version');
  });
});

describe('exitCodeFor', () => {
  it('maps ALLOW, REVIEW and BLOCK to 0, 1 and 2', () => {
    expect(exitCodeFor('ALLOW')).toBe(0);
    expect(exitCodeFor('REVIEW')).toBe(1);
    expect(exitCodeFor('BLOCK')).toBe(2);
  });
});

describe('formatHookMessage', () => {
  it('prints the block message without colors and stays within 5 lines', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST', { suggestion: { name: 'jscodeshift', reason: 'close name', from: 'name' } });
    const lines = formatHookMessage(verdict, false).split('\n');
    expect(lines).toEqual([
      'PHANTOM IMPORTS · ✗ BLOCK · Ghost',
      'ghostly-fake-lib (npm) does not exist on the registry.',
      'Invented by: 3/3 models (seance:2026-11-26)',
      'Did you mean: jscodeshift ?',
      'Fix: replace ghostly-fake-lib with jscodeshift, then retry.',
    ]);
  });

  it('adds Night-palette escapes only when color is on', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST');
    expect(formatHookMessage(verdict, true)).toContain(`${ESC}[38;2;255;92;108m`);
    expect(formatHookMessage(verdict, false)).not.toContain(ESC);
  });

  it('drops the suggestion line and uses a generic fix when there is no suggestion', () => {
    const lines = formatHookMessage(fakeVerdict('BLOCK', 'GHOST'), false).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('Fix: do not install ghostly-fake-lib; ask the user for a verified package.');
  });

  it('ends REVIEW with the allowlist line', () => {
    const lines = formatHookMessage(fakeVerdict('REVIEW', 'FOG'), false).split('\n');
    expect(lines[0]).toBe('PHANTOM IMPORTS · ⚠ REVIEW · Fog');
    expect(lines.at(-1)).toBe('Ask the user before installing. To allow: add it to .phantom/allowlist.json.');
  });

  it('prints ALLOW with no fix line', () => {
    const lines = formatHookMessage(fakeVerdict('ALLOW', 'LIVING', { reasons: ['Looks healthy.'], signals: [] }), false).split('\n');
    expect(lines).toEqual(['PHANTOM IMPORTS · ✓ ALLOW · Living', 'Looks healthy.']);
  });

  it('puts the Fix line directly after the Did you mean line for BLOCK', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST', { suggestion: { name: 'real-fake-lib', reason: 'close name', from: 'name' } });
    const lines = formatHookMessage(verdict, false).split('\n');
    const at = lines.indexOf('Did you mean: real-fake-lib ?');
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toBe('Fix: replace ghostly-fake-lib with real-fake-lib, then retry.');
  });

  it('prints Did you mean but no Fix line for REVIEW with a suggestion', () => {
    const verdict = fakeVerdict('REVIEW', 'POSSESSED', { suggestion: { name: 'real-fake-lib', reason: 'close name', from: 'name' } });
    const lines = formatHookMessage(verdict, false).split('\n');
    expect(lines).toContain('Did you mean: real-fake-lib ?');
    expect(lines.some((line) => line.startsWith('Fix:'))).toBe(false);
  });

  it.each<[Action, Diagnosis]>([
    ['BLOCK', 'GHOST'],
    ['REVIEW', 'FOG'],
    ['ALLOW', 'LIVING'],
  ])('has no Did you mean line without a suggestion (%s)', (action, diagnosis) => {
    expect(formatHookMessage(fakeVerdict(action, diagnosis), false)).not.toContain('Did you mean');
  });

  it.each<Action>(['BLOCK', 'REVIEW', 'ALLOW'])('never exceeds 5 lines with a suggestion (%s)', (action) => {
    const verdict = fakeVerdict(action, 'GHOST', { suggestion: { name: 'real-fake-lib', reason: 'close name', from: 'name' } });
    expect(formatHookMessage(verdict, false).split('\n').length).toBeLessThanOrEqual(5);
  });

  it('strips control characters from package text', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST', { reasons: [`bad${ESC}[2Jname`] });
    expect(formatHookMessage(verdict, false)).not.toContain(ESC);
  });
});

describe('main', () => {
  let out: string;
  let err: string;
  const savedNoColor = process.env.NO_COLOR;

  beforeEach(() => {
    out = '';
    err = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      err += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (savedNoColor === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = savedNoColor;
  });

  const NOW = ['--now', '2026-11-30T00:00:00Z'];

  it('--json prints the verdict as JSON and exits 2 for a ghost (--demo)', async () => {
    const code = await main(['npm', 'demo-ghost-lib', '--demo', '--json', ...NOW]);
    const verdict = JSON.parse(out) as Verdict;
    expect(code).toBe(2);
    expect(verdict).toMatchObject({ action: 'BLOCK', diagnosis: 'GHOST', demo: true });
    expect(verdict.package).toMatchObject({ name: 'demo-ghost-lib', source: 'cli' });
    expect(verdict.checkedAt).toBe('2026-11-30T00:00:00.000Z');
  });

  it('prints the hook message with colors by default', async () => {
    delete process.env.NO_COLOR;
    await main(['npm', 'demo-ghost-lib', '--demo', ...NOW]);
    expect(out).toContain(ESC);
    expect(out).toContain('BLOCK');
  });

  it('prints no escape codes when NO_COLOR is set', async () => {
    process.env.NO_COLOR = '1';
    const code = await main(['npm', 'demo-ghost-lib', '--demo', ...NOW]);
    expect(code).toBe(2);
    expect(out).not.toContain(ESC);
    expect(out.startsWith('PHANTOM IMPORTS · ✗ BLOCK · Ghost\n')).toBe(true);
    expect(out.trimEnd().split('\n').length).toBeLessThanOrEqual(5);
  });

  it('--demo works offline and exits 0 for a healthy fixture', async () => {
    const code = await main(['npm', 'demo-healthy-lib', '--demo', '--json', ...NOW]);
    expect(JSON.parse(out)).toMatchObject({ action: 'ALLOW', demo: true });
    expect(code).toBe(0);
  });

  it('--fixtures takes precedence over the --demo folder and exits 1 for REVIEW', async () => {
    // The test folder has no registry fixtures, so the registry cannot be verified: REVIEW + FOG.
    // With --demo alone the same package is ALLOW (see the --demo test above).
    const code = await main(['npm', 'demo-healthy-lib', '--demo', '--fixtures', HERE, '--json', ...NOW]);
    expect(JSON.parse(out)).toMatchObject({ action: 'REVIEW', diagnosis: 'FOG' });
    expect(code).toBe(1);
  });

  it('--fixtures with the real folder gives the same result as --demo', async () => {
    const code = await main(['npm', 'demo-healthy-lib', '--fixtures', FIXTURES, '--demo', '--json', ...NOW]);
    expect(JSON.parse(out).action).toBe('ALLOW');
    expect(code).toBe(0);
  });

  it('--now sets the clock used for checkedAt', async () => {
    await main(['npm', 'demo-healthy-lib', '--demo', '--json', '--now', '2026-01-02T03:04:05Z']);
    expect(JSON.parse(out).checkedAt).toBe('2026-01-02T03:04:05.000Z');
  });

  it.each([
    ['bad ecosystem', ['gem', 'foo']],
    ['empty spec', ['npm', '']],
    ['invalid --now', ['npm', 'foo', '--now', 'nope']],
    ['unknown option', ['npm', 'foo', '--bogus']],
    ['option missing value', ['npm', 'foo', '--fixtures']],
  ])('exits 3 with one usage line on stderr for %s', async (_label, argv) => {
    const code = await main(argv);
    expect(code).toBe(3);
    expect(out).toBe('');
    expect(err.trimEnd().split('\n')).toHaveLength(1);
    expect(err).toContain('Usage: phantom check');
  });
});

describe('seance', () => {
  it('stays a separate entry point that check does not touch', () => {
    const pkg = JSON.parse(readFileSync(resolve(HERE, '../package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.seance).toBe('tsx src/seance.ts');
    const indexSource = readFileSync(resolve(HERE, '../src/index.ts'), 'utf8');
    expect(indexSource).not.toContain('seance');
  });
});
