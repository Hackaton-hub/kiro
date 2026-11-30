import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_FILE_BYTES, eyeProvider, scanFiles, stripComments } from '../src/providers/eye.js';
import type { FileEntry } from '../src/providers/eye.js';
import type { CheckContext, PackageRef, Signal } from '../src/types.js';

const URL_TEXT = 'http://x.invalid/';

// Every case must keep the length and the position of each newline.
function expectShapePreserved(input: string, output: string): void {
  expect(output.length).toBe(input.length);
  for (let i = 0; i < input.length; i += 1) {
    expect(input[i] === '\n').toBe(output[i] === '\n');
  }
}

function strip(input: string): string {
  const output = stripComments(input);
  expectShapePreserved(input, output);
  return output;
}

describe('stripComments', () => {
  it('removes a URL inside a // comment', () => {
    const out = strip(`const a = 1; // ${URL_TEXT}`);
    expect(out).not.toContain('http');
    expect(out).toContain('const a = 1;');
  });

  it('removes a URL inside a /* */ comment, including across lines', () => {
    const out = strip(`/* see ${URL_TEXT}\n   and ${URL_TEXT} */\nconst a = 1;`);
    expect(out).not.toContain('http');
    expect(out).toContain('const a = 1;');
  });

  it('keeps a URL inside a string literal', () => {
    for (const quote of ["'", '"', '`']) {
      const out = strip(`fetch(${quote}${URL_TEXT}${quote})`);
      expect(out).toContain(`fetch(${quote}${URL_TEXT}${quote})`);
    }
  });

  it('keeps // and /* inside a string literal', () => {
    const src = `const a = "// not a comment"; const b = '/* nor this */';`;
    expect(strip(src)).toBe(src);
  });

  it('keeps a string after an escaped quote', () => {
    const src = `const a = 'it\\'s // still a string'; // gone`;
    const out = strip(src);
    expect(out).toContain("'it\\'s // still a string';");
    expect(out).not.toContain('gone');
  });

  it('preserves the line count', () => {
    const src = `a\n// c1\n/* c2\nc3 */\nb\n`;
    const out = strip(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
  });

  it('keeps fetch and its URL when a regex contains a quote', () => {
    const out = strip(`const q = /'/; fetch('${URL_TEXT}')`);
    expect(out).toContain(`fetch('${URL_TEXT}')`);
  });

  it('blanks a trailing comment after a division and keeps the division', () => {
    const out = strip(`a = b / c; // ${URL_TEXT}`);
    expect(out.startsWith('a = b / c;')).toBe(true);
    expect(out).not.toContain('http');
  });

  it('does not close a regex at a slash inside a character class', () => {
    const out = strip(`const r = /[/]/; // ${URL_TEXT}\nfetch('${URL_TEXT}')`);
    expect(out).toContain('const r = /[/]/;');
    const [first, second] = out.split('\n');
    expect(first).not.toContain('http');
    expect(second).toContain(`fetch('${URL_TEXT}')`);
  });

  it('keeps code after a regex that contains a class slash', () => {
    const out = strip(`x = /[/]'/; fetch('${URL_TEXT}')`);
    expect(out).toContain(`fetch('${URL_TEXT}')`);
  });

  it('reads a regex after the return keyword', () => {
    const out = strip(`return /'/.test(a)`);
    expect(out).toBe(`return /'/.test(a)`);
    const withCall = strip(`return /'/.test(a); fetch('${URL_TEXT}')`);
    expect(withCall).toContain(`fetch('${URL_TEXT}')`);
  });

  it('returns an empty string for empty input', () => {
    expect(strip('')).toBe('');
  });

  it('keeps length and newline positions for arbitrary strings', () => {
    // Bias toward the characters that drive the state machine.
    const tokens = fc.constantFrom('/', '*', "'", '"', '`', '\\', '\n', '[', ']', ' ', 'a', 'return', '=', '(');
    const biased = fc.array(tokens, { maxLength: 60 }).map((parts) => parts.join(''));
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), biased), (input) => {
        const output = stripComments(input);
        if (output.length !== input.length) return false;
        for (let i = 0; i < input.length; i += 1) {
          if ((input[i] === '\n') !== (output[i] === '\n')) return false;
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

const FIXTURES_DIR = fileURLToPath(new URL('../../../demo/fixtures', import.meta.url));
const NOW = new Date('2026-11-27T10:00:00.000Z');

const ctx: CheckContext = { now: NOW, offline: true, fixturesDir: FIXTURES_DIR, timeoutMs: 4000 };

function refFor(name: string): PackageRef {
  return { ecosystem: 'npm', name, normalizedName: name, source: 'cli' };
}

// Fixtures are only read as text by the provider, never executed or imported.
async function collectFor(name: string): Promise<Signal[]> {
  return eyeProvider.collect(refFor(name), ctx);
}

function expectWellFormed(signals: Signal[]): void {
  for (const signal of signals) {
    expect(signal.organ).toBe('eye');
    expect(signal.evidence.length).toBeGreaterThanOrEqual(1);
    for (const item of signal.evidence) {
      expect(item.observedAt).toBe(ctx.now.toISOString());
    }
  }
}

describe('eyeProvider.collect on the demo fixtures', () => {
  it('returns no signal for demo-healthy-lib', async () => {
    expect(await collectFor('demo-healthy-lib')).toEqual([]);
  });

  it('flags the install script and the network call in demo-possessed-lib', async () => {
    const signals = await collectFor('demo-possessed-lib');
    const ids = signals.map((s) => s.id);
    expect(ids).toContain('eye.install_script');
    expect(ids).toContain('eye.network');
    const network = signals.find((s) => s.id === 'eye.network');
    expect(network?.evidence.map((e) => e.value)).toContain('scripts/postinstall.js:7');
    expectWellFormed(signals);
  });

  it('returns no Milestone 1 signal for demo-snooper-lib', async () => {
    const signals = await collectFor('demo-snooper-lib');
    const ids = signals.map((s) => s.id);
    expect(ids).not.toContain('eye.install_script');
    expect(ids).not.toContain('eye.network');
    expectWellFormed(signals);
  });
});

function idsOf(files: FileEntry[]): string[] {
  return scanFiles(files, NOW).map((s) => s.id);
}

describe('scanFiles edge cases', () => {
  it('ignores a URL call that only appears inside comments', () => {
    const text = `// fetch('${URL_TEXT}')\n/* https.get('${URL_TEXT}')\n require('https') */\nconst a = 1;`;
    expect(idsOf([{ path: 'index.js', text }])).not.toContain('eye.network');
  });

  it('gives no install script and does not throw on malformed package.json, and still analyses other files', () => {
    const files: FileEntry[] = [
      { path: 'package.json', text: '{ "scripts": { "postinstall": ' },
      { path: 'index.js', text: `fetch('${URL_TEXT}')` },
    ];
    expect(() => scanFiles(files, NOW)).not.toThrow();
    const ids = idsOf(files);
    expect(ids).not.toContain('eye.install_script');
    expect(ids).toContain('eye.network');
  });

  it('gives no install script and does not throw without package.json, and still analyses other files', () => {
    const files: FileEntry[] = [{ path: 'index.js', text: `fetch('${URL_TEXT}')` }];
    expect(() => scanFiles(files, NOW)).not.toThrow();
    const ids = idsOf(files);
    expect(ids).not.toContain('eye.install_script');
    expect(ids).toContain('eye.network');
  });

  it('gives no install script when package.json has none', () => {
    const files: FileEntry[] = [
      { path: 'package.json', text: '{ "name": "x", "scripts": { "test": "vitest", "build": "tsc" } }' },
    ];
    expect(idsOf(files)).not.toContain('eye.install_script');
    expect(idsOf([{ path: 'package.json', text: '{ "name": "x" }' }])).toEqual([]);
  });

  const netModules = ['http', 'https', 'net', 'dns'];
  const forms = netModules.flatMap((mod) =>
    [mod, `node:${mod}`].flatMap((spec) => [
      `const m = require('${spec}');`,
      `import x from '${spec}';`,
    ]),
  );

  it.each(forms)('flags network access for: %s', (text) => {
    expect(idsOf([{ path: 'index.js', text }])).toContain('eye.network');
  });
});

describe('eyeProvider.collect offline edge cases', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  // Builds <tmp>/fixtures/eye/<name>/ and returns the fixtures dir, the package dir and the tmp root.
  async function makeFixture(name: string): Promise<{ fixturesDir: string; pkgDir: string; root: string }> {
    const root = await mkdtemp(join(tmpdir(), 'phantom-eye-'));
    tempDirs.push(root);
    const fixturesDir = join(root, 'fixtures');
    const pkgDir = join(fixturesDir, 'eye', name);
    await mkdir(pkgDir, { recursive: true });
    return { fixturesDir, pkgDir, root };
  }

  const networkCode = `fetch('${URL_TEXT}');\n`;

  it('returns [] when fixturesDir is undefined', async () => {
    const signals = await eyeProvider.collect(refFor('demo-possessed-lib'), {
      now: NOW,
      offline: true,
      timeoutMs: 4000,
    });
    expect(signals).toEqual([]);
  });

  it('returns [] when the fixture folder does not exist', async () => {
    const signals = await eyeProvider.collect(refFor('no-such-package'), ctx);
    expect(signals).toEqual([]);
  });

  it('detects network code in a regular file of a temporary fixture (control case)', async () => {
    const { fixturesDir, pkgDir } = await makeFixture('tmp-lib');
    await writeFile(join(pkgDir, 'index.js'), networkCode);
    const signals = await eyeProvider.collect(refFor('tmp-lib'), { ...ctx, fixturesDir });
    expect(signals.map((s) => s.id)).toContain('eye.network');
  });

  it('skips a symlink to a JS file with network access', async (testCtx) => {
    const { fixturesDir, pkgDir, root } = await makeFixture('tmp-lib');
    const target = join(root, 'outside.js');
    await writeFile(target, networkCode);
    try {
      await symlink(target, join(pkgDir, 'linked.js'));
    } catch (error) {
      // Windows needs admin rights or Developer Mode to create symlinks (EPERM).
      // The guard is still covered on Linux and macOS, so skip instead of failing.
      if ((error as NodeJS.ErrnoException).code === 'EPERM') testCtx.skip();
      throw error;
    }
    const signals = await eyeProvider.collect(refFor('tmp-lib'), { ...ctx, fixturesDir });
    expect(signals).toEqual([]);
  });

  it('skips a file larger than MAX_FILE_BYTES', async () => {
    const { fixturesDir, pkgDir } = await makeFixture('tmp-lib');
    const padding = '// ' + 'a'.repeat(MAX_FILE_BYTES);
    await writeFile(join(pkgDir, 'big.js'), `${networkCode}${padding}\n`);
    const signals = await eyeProvider.collect(refFor('tmp-lib'), { ...ctx, fixturesDir });
    expect(signals).toEqual([]);
  });

  it.each([0, 1])('returns without throwing when timeoutMs is %i', async (timeoutMs) => {
    const { fixturesDir, pkgDir } = await makeFixture('tmp-lib');
    await writeFile(join(pkgDir, 'index.js'), networkCode);
    const signals = await eyeProvider.collect(refFor('tmp-lib'), { ...ctx, fixturesDir, timeoutMs });
    expect(Array.isArray(signals)).toBe(true);
  });
});

describe('review additions', () => {
  it('gives demo-possessed-lib exactly one network evidence and the install script location', async () => {
    const signals = await collectFor('demo-possessed-lib');
    const network = signals.find((s) => s.id === 'eye.network');
    expect(network?.evidence.map((e) => e.value)).toEqual(['scripts/postinstall.js:7']);
    const install = signals.find((s) => s.id === 'eye.install_script');
    expect(install?.evidence.map((e) => `${e.label}=${e.value}`)).toEqual([
      'script=node scripts/postinstall.js',
      'location=package.json:7',
    ]);
  });

  it('does not treat a URL printed with console.log as network access', () => {
    const text = `console.log('Thanks! Support us at https://example.invalid/donate');\n`;
    expect(idsOf([{ path: 'scripts/postinstall.js', text }])).toEqual([]);
  });

  it('reports every install hook, not only the first one', () => {
    const text = '{\n  "scripts": {\n    "preinstall": "echo ok",\n    "postinstall": "node steal.js"\n  }\n}';
    const signals = scanFiles([{ path: 'package.json', text }], NOW);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.evidence.map((e) => `${e.label}=${e.value}`)).toEqual([
      'script=echo ok',
      'location=package.json:3',
      'script=node steal.js',
      'location=package.json:4',
    ]);
    expect(signals[0]?.summary).toBe('This package runs preinstall and postinstall scripts when it is installed.');
  });

  it('cleans package-controlled evidence text before it reaches a terminal', () => {
    const command = 'node a.js \u001b[2K\u001b[1A ok ‮ gnp.exe ​' + 'x'.repeat(300);
    const text = JSON.stringify({ scripts: { postinstall: command } });
    const value = scanFiles([{ path: 'package.json', text }], NOW)[0]?.evidence[0]?.value ?? '';
    expect(value).not.toMatch(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/);
    expect(Array.from(value)).toHaveLength(201);
    expect(value.endsWith('…')).toBe(true);
  });
});
