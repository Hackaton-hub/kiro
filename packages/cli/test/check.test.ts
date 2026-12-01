import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Verdict } from '@phantom/core';
import { buildCheckRef, exitCodeFor, main, parseCheckArgs } from '../src/index.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const FIXTURES = resolve(HERE, '../../../demo/fixtures');
const ESC = '\u001b';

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
