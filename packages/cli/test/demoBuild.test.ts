import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDemoVerdicts, DEFAULT_FIXTURES_DIR } from '../src/demoBuild.js';

const PREFIXED = ['npm__demo-healthy-lib.json', 'npm__demo-ghost-lib.json', 'pypi__demo-ghost-py.json'];
const UNPREFIXED = 'ghost.json';

let root: string;
let fixturesDir: string;
let outDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'phantom-demobuild-'));
  fixturesDir = join(root, 'fixtures');
  outDir = join(root, 'verdicts');
  await mkdir(join(fixturesDir, 'registry'), { recursive: true });
  for (const f of [...PREFIXED, UNPREFIXED]) {
    await copyFile(join(DEFAULT_FIXTURES_DIR, 'registry', f), join(fixturesDir, 'registry', f));
  }
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('buildDemoVerdicts', () => {
  it('writes one verdict per prefixed fixture and skips the unprefixed one', async () => {
    const written = await buildDemoVerdicts(fixturesDir, outDir);

    expect(written.map((p) => basename(p)).sort()).toEqual([...PREFIXED].sort());
    expect((await readdir(outDir)).sort()).toEqual([...PREFIXED].sort());
    expect(await readdir(outDir)).not.toContain(UNPREFIXED);
  });

  it('writes valid verdict JSON that is never ALLOW for a ghost', async () => {
    await buildDemoVerdicts(fixturesDir, outDir);
    const ghost = JSON.parse(await readFile(join(outDir, 'npm__demo-ghost-lib.json'), 'utf8'));

    expect(ghost.package.name).toBe('demo-ghost-lib');
    expect(ghost.package.ecosystem).toBe('npm');
    expect(ghost.demo).toBe(true);
    expect(ghost.action).not.toBe('ALLOW');
  });

  it('is deterministic across two runs', async () => {
    await buildDemoVerdicts(fixturesDir, outDir);
    const first = await readFile(join(outDir, 'pypi__demo-ghost-py.json'), 'utf8');
    await buildDemoVerdicts(fixturesDir, outDir);
    expect(await readFile(join(outDir, 'pypi__demo-ghost-py.json'), 'utf8')).toBe(first);
  });
});

describe('root package.json scripts', () => {
  it('test, lint and demo do not reference demo:build', async () => {
    const pkgPath = fileURLToPath(new URL('../../../package.json', import.meta.url));
    const scripts = JSON.parse(await readFile(pkgPath, 'utf8')).scripts as Record<string, string>;

    for (const name of ['test', 'lint', 'demo']) {
      expect(scripts[name]).toBeDefined();
      expect(scripts[name]).not.toContain('demo:build');
    }
  });
});
