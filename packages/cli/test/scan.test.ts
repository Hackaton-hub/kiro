import { describe, expect, it } from 'vitest';
import type { CheckContext, PackageRef, Verdict } from '@phantom/core';
import { DEMO_NOW } from '../src/demoBuild.js';
import { MAX_DEPENDENCIES, parseScanArgs, runScan } from '../src/scan.js';
import { fakeCheck } from './scanHelpers.js';

const pkg = (deps: Record<string, string>, dev: Record<string, string> = {}): string =>
  JSON.stringify({ dependencies: deps, devDependencies: dev });
const reader = (content: string) => async () => content;
const args = (path: string, extra: Partial<Parameters<typeof runScan>[0]> = {}) => ({
  path,
  json: false,
  demo: false,
  ...extra,
});

describe('parseScanArgs', () => {
  it('reads the path and flags, with or without the scan word', () => {
    expect(parseScanArgs(['scan', 'package.json', '--json', '--demo'])).toEqual({
      path: 'package.json',
      json: true,
      demo: true,
    });
    expect(parseScanArgs(['requirements.txt'])).toEqual({ path: 'requirements.txt', json: false, demo: false });
  });

  it('reads --fixtures and --now', () => {
    const parsed = parseScanArgs(['package.json', '--fixtures=./f', '--now', '2026-11-30']);
    expect(parsed).toMatchObject({ fixtures: './f' });
    expect('now' in parsed && parsed.now?.toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  it.each([
    [[], 'missing'],
    [['a.json', 'b.json'], 'one manifest'],
    [['package.json', '--wat'], 'Unknown option'],
    [['package.json', '--now'], 'needs a value'],
    [['package.json', '--now', 'yesterday'], 'ISO date'],
  ])('rejects %j', (argv, message) => {
    const parsed = parseScanArgs(argv);
    expect('error' in parsed && parsed.error).toContain(message);
  });
});

describe('runScan', () => {
  it('exits 0 when every dependency is ALLOW and prints one line each', async () => {
    const fake = fakeCheck();
    const r = await runScan(args('package.json'), {
      check: fake.check,
      readFile: reader(pkg({ 'demo-a-lib': '^1.0.0' }, { 'demo-b-lib': '*' })),
    });
    expect(r.exitCode).toBe(0);
    const lines = r.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^✓ ALLOW\s+Living\s+demo-a-lib$/);
    expect(r.stderr).toBe('');
  });

  it('exits 1 on a REVIEW and prints the detailed hook message after the summary', async () => {
    const r = await runScan(args('package.json'), {
      check: fakeCheck({ 'demo-b-lib': 'REVIEW' }).check,
      readFile: reader(pkg({ 'demo-a-lib': '1', 'demo-b-lib': '1' })),
    });
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toContain('⚠ REVIEW');
    expect(r.stdout).toContain('PHANTOM IMPORTS · ⚠ REVIEW · Possessed');
    expect(r.stdout).toContain('Ask the user before installing.');
    expect(r.stdout).not.toContain('PHANTOM IMPORTS · ✓');
  });

  it('exits 2 when there is a BLOCK, even next to a REVIEW', async () => {
    const r = await runScan(args('package.json'), {
      check: fakeCheck({ 'demo-a-lib': 'REVIEW', 'demo-b-lib': 'BLOCK' }).check,
      readFile: reader(pkg({ 'demo-a-lib': '1', 'demo-b-lib': '1' })),
    });
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toContain('✗ BLOCK');
    expect(r.stdout).toContain('Fix: do not install demo-b-lib');
  });

  it('prints plain text without color escapes when color is off', async () => {
    const r = await runScan(args('package.json'), {
      check: fakeCheck({ 'demo-a-lib': 'BLOCK' }).check,
      readFile: reader(pkg({ 'demo-a-lib': '1' })),
      color: false,
    });
    expect(r.stdout).not.toContain('\u001b');
  });

  it('--json prints one Verdict per dependency', async () => {
    const r = await runScan(args('package.json', { json: true }), {
      check: fakeCheck({ 'demo-a-lib': 'BLOCK' }).check,
      readFile: reader(pkg({ 'demo-a-lib': '1', 'demo-b-lib': '1' })),
    });
    const verdicts = JSON.parse(r.stdout) as Verdict[];
    expect(verdicts.map((v) => v.package.name)).toEqual(['demo-a-lib', 'demo-b-lib']);
    expect(r.exitCode).toBe(2);
  });

  it('builds refs with source manifest, normalized name and version', async () => {
    const fake = fakeCheck();
    await runScan(args('requirements.txt'), { check: fake.check, readFile: reader('Demo_Py_Lib==1.2.3\n') });
    expect(fake.calls[0]).toMatchObject({
      ecosystem: 'pypi',
      name: 'Demo_Py_Lib',
      normalizedName: 'demo-py-lib',
      version: '==1.2.3', // the shared parser keeps the PEP 440 operator, as the MCP server does
      source: 'manifest',
    });
  });

  it('reads pyproject.toml', async () => {
    const fake = fakeCheck();
    const toml = '[project]\nname = "x"\ndependencies = ["demo-a-py>=1", "demo-b-py"]\n';
    const r = await runScan(args('sub/pyproject.toml'), { check: fake.check, readFile: reader(toml) });
    expect(fake.calls.map((c) => c.name)).toEqual(['demo-a-py', 'demo-b-py']);
    expect(r.exitCode).toBe(0);
  });

  it('--demo is offline, on the demo fixtures, at the fixed demo date', async () => {
    const fake = fakeCheck();
    await runScan(args('package.json', { demo: true }), { check: fake.check, readFile: reader(pkg({ 'demo-a-lib': '1' })) });
    const ctx = fake.contexts[0] as CheckContext;
    expect(ctx.offline).toBe(true);
    expect(ctx.now).toEqual(DEMO_NOW);
    expect(ctx.fixturesDir).toMatch(/demo[\\/]fixtures$/);
  });

  it('without --demo the context is online', async () => {
    const fake = fakeCheck();
    await runScan(args('package.json'), { check: fake.check, readFile: reader(pkg({ 'demo-a-lib': '1' })) });
    expect((fake.contexts[0] as CheckContext).offline).toBe(false);
  });

  it('a failed check is never ALLOW: exit 2 and a "could not check" message', async () => {
    const r = await runScan(args('package.json'), {
      check: async (ref: PackageRef) => {
        if (ref.name === 'demo-b-lib') throw new Error('boom');
        return fakeCheck().check(ref, { now: new Date(), offline: true, timeoutMs: 1 });
      },
      readFile: reader(pkg({ 'demo-a-lib': '1', 'demo-b-lib': '1' })),
    });
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('could not check demo-b-lib');
    expect(r.stdout).toContain('UNCHECKED');
  });

  it('lists entries that do not come from the registry on stderr, and does not check them', async () => {
    const fake = fakeCheck();
    const r = await runScan(args('package.json'), {
      check: fake.check,
      readFile: reader(pkg({ 'demo-a-lib': '1', 'demo-local-lib': 'file:../local' })),
    });
    expect(fake.calls.map((c) => c.name)).toEqual(['demo-a-lib']);
    expect(r.stderr).toContain('Skipped, not checked: demo-local-lib');
    expect(r.exitCode).toBe(0);
  });

  it('says so when there is nothing to check', async () => {
    const fake = fakeCheck();
    const r = await runScan(args('package.json'), { check: fake.check, readFile: reader('{}') });
    expect(r).toMatchObject({ exitCode: 0, stdout: 'No dependencies to check.\n' });
    expect(fake.calls).toHaveLength(0);
  });

  it('cleans control characters in names', async () => {
    const r = await runScan(args('package.json'), {
      check: fakeCheck().check,
      readFile: reader(JSON.stringify({ dependencies: { 'demo-\u001b[31mlib': '1' } })),
    });
    expect(r.stdout).not.toContain('\u001b');
  });

  describe('usage errors (exit 3, no check call)', () => {
    const cases: Array<[string, string, () => Promise<string>]> = [
      ['unknown kind', 'notes.txt', async () => ''],
      ['unreadable file', 'package.json', async () => Promise.reject(new Error('ENOENT'))],
      ['invalid JSON', 'package.json', async () => '{ not json'],
      ['too many dependencies', 'package.json', async () => pkg(Object.fromEntries(Array.from({ length: MAX_DEPENDENCIES + 1 }, (_, i) => [`demo-lib-${i}`, '1'])))],
    ];
    it.each(cases)('%s', async (_label, path, read) => {
      const fake = fakeCheck();
      const r = await runScan(args(path), { check: fake.check, readFile: read });
      expect(r.exitCode).toBe(3);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('Usage: phantom scan');
      expect(fake.calls).toHaveLength(0);
    });
  });

  it('a real missing file gives exit 3 with the default reader', async () => {
    const r = await runScan(args('definitely/missing/package.json'), { check: fakeCheck().check });
    expect(r.exitCode).toBe(3);
  });
});
