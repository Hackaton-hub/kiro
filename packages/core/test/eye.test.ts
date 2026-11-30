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

  it('returns no install script or network signal for demo-snooper-lib', async () => {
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

describe('secret access detection', () => {
  const secretSignal = (files: FileEntry[]): Signal | undefined =>
    scanFiles(files, NOW).find((s) => s.id === 'eye.secret_access');

  it('flags demo-snooper-lib on the line reading fake-home/.ssh/id_rsa, without file content', async () => {
    const signals = await collectFor('demo-snooper-lib');
    const secret = signals.find((s) => s.id === 'eye.secret_access');
    expect(secret).toBeDefined();
    expect(secret?.evidence.map((e) => e.value)).toContain('index.js:5');
    expectWellFormed(signals);
    expect(JSON.stringify(secret)).not.toContain('Not a real key. Phantom Imports demo.');
  });

  it('flags an .npmrc read', () => {
    const text = `const fs = require('fs');\nfs.readFileSync(require('os').homedir() + '/.npmrc', 'utf8');`;
    const signal = secretSignal([{ path: 'index.js', text }]);
    expect(signal?.evidence.map((e) => e.value)).toEqual(['index.js:2']);
  });

  it('flags use of the whole process.env object', () => {
    const text = `const a = 1;\nsend(JSON.stringify(process.env));`;
    const signal = secretSignal([{ path: 'index.js', text }]);
    expect(signal?.evidence.map((e) => e.value)).toEqual(['index.js:2']);
  });

  it('does not flag process.env.NODE_ENV alone', () => {
    const text = `if (process.env.NODE_ENV === 'production') { run(); }`;
    expect(secretSignal([{ path: 'index.js', text }])).toBeUndefined();
  });

  it('does not flag a secret path that only appears in a comment', () => {
    const text = `// reads ~/.ssh/id_rsa\nconst a = 1;`;
    expect(secretSignal([{ path: 'index.js', text }])).toBeUndefined();
  });

  it('never puts the matched line text in the evidence', () => {
    const text = `const dumpedSecretsXyz = JSON.stringify(process.env); // SECRET_MARKER_123`;
    const signal = secretSignal([{ path: 'index.js', text }]);
    expect(signal).toBeDefined();
    expect(JSON.stringify(signal)).not.toContain('SECRET_MARKER_123');
    expect(JSON.stringify(signal)).not.toContain('dumpedSecretsXyz');
  });

  // Review: secret_access is decisive (the Judge blocks on it), so common healthy
  // uses of process.env must never trigger it.
  it.each([
    'const { NODE_ENV, HOME } = process.env;',
    "spawn(cmd, { env: { ...process.env, CI: '1' } });",
    "execa('tsc', [], { env: process.env });",
    "const ci = process.env['CI'];",
  ])('does not flag a common healthy use of process.env: %s', (text) => {
    expect(secretSignal([{ path: 'index.js', text }])).toBeUndefined();
  });

  it.each([
    'Object.keys(process.env).forEach(send);',
    'for (const key in process.env) out[key] = process.env[key];',
  ])('flags the whole environment being enumerated: %s', (text) => {
    expect(secretSignal([{ path: 'index.js', text }])).toBeDefined();
  });
});

describe('obfuscation detection', () => {
  const obfuscationSignal = (files: FileEntry[]): Signal | undefined =>
    scanFiles(files, NOW).find((s) => s.id === 'eye.obfuscation');

  const blob = (length: number): string => 'QUJD'.repeat(Math.ceil(length / 4)).slice(0, length);

  it('flags eval(Buffer.from(x, "base64")) with path:line evidence', () => {
    const text = `const a = 1;\neval(Buffer.from(payload, 'base64').toString());`;
    const signal = obfuscationSignal([{ path: 'lib/index.js', text }]);
    expect(signal?.id).toBe('eye.obfuscation');
    expect(signal?.organ).toBe('eye');
    expect(signal?.evidence.map((e) => e.value)).toEqual(['lib/index.js:2']);
    expect(signal?.evidence[0]?.source).toBe('lib/index.js');
  });

  it('flags eval(atob(...))', () => {
    expect(obfuscationSignal([{ path: 'index.js', text: 'eval(atob(data));' }])).toBeDefined();
  });

  it('does not flag an eval pattern that only appears in a comment', () => {
    const text = `// eval(Buffer.from(x, 'base64'))\nconst a = 1;`;
    expect(obfuscationSignal([{ path: 'index.js', text }])).toBeUndefined();
  });

  it('does not flag eval of a plain string or a non-JS file', () => {
    expect(obfuscationSignal([{ path: 'index.js', text: "eval('1 + 1');" }])).toBeUndefined();
    const text = `eval(Buffer.from(x, 'base64'))`;
    expect(obfuscationSignal([{ path: 'README.md', text }])).toBeUndefined();
  });

  it('flags an encoded line longer than 2000 characters', () => {
    const text = `const a = 1;\n${blob(2001)}\n`;
    const signal = obfuscationSignal([{ path: 'dist/payload.js', text }]);
    expect(signal?.evidence.map((e) => e.value)).toEqual(['dist/payload.js:2']);
  });

  it('does not flag an encoded line of exactly 2000 characters', () => {
    expect(obfuscationSignal([{ path: 'index.js', text: blob(2000) }])).toBeUndefined();
  });

  it('flags an encoded line that contains "//" in its base64 alphabet', () => {
    const text = `${blob(1500)}//${blob(1000)}`;
    expect(obfuscationSignal([{ path: 'index.js', text }])).toBeDefined();
  });

  it('does not flag a long line that has whitespace, semicolons or braces', () => {
    const minified = 'var a=function(){return 1};'.repeat(120);
    expect(minified.length).toBeGreaterThan(2000);
    expect(obfuscationSignal([{ path: 'dist/app.min.js', text: minified }])).toBeUndefined();
    expect(obfuscationSignal([{ path: 'index.js', text: `${blob(1500)} ${blob(1000)}` }])).toBeUndefined();
  });

  it('does not flag a long line that is only a comment', () => {
    expect(obfuscationSignal([{ path: 'index.js', text: `//${blob(2500)}` }])).toBeUndefined();
  });

  it('caps evidence at 10 items and keeps every signal well formed', () => {
    const text = Array.from({ length: 25 }, () => 'eval(atob(x));').join('\n');
    const signals = scanFiles([{ path: 'index.js', text }], NOW).filter((s) => s.id === 'eye.obfuscation');
    expect(signals).toHaveLength(1);
    expect(signals[0]?.evidence).toHaveLength(10);
    expectWellFormed(signals);
  });

  it('caps evidence across several files', () => {
    const text = Array.from({ length: 6 }, () => 'eval(atob(x));').join('\n');
    const files: FileEntry[] = ['a.js', 'b.js', 'c.js'].map((path) => ({ path, text }));
    expect(obfuscationSignal(files)?.evidence).toHaveLength(10);
  });

  it('keeps every obfuscation signal well formed for arbitrary text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (text) => {
        const signals = scanFiles([{ path: 'index.js', text }], NOW).filter((s) => s.id === 'eye.obfuscation');
        for (const signal of signals) {
          if (signal.organ !== 'eye') return false;
          if (signal.evidence.length < 1 || signal.evidence.length > 10) return false;
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });
});

describe('obfuscation review additions', () => {
  const ids = (text: string): string[] =>
    scanFiles([{ path: 'a.js', text }], NOW).map((s) => s.id);
  const payload = 'QUJD'.repeat(700);

  it('flags a long base64 payload kept in a string', () => {
    expect(ids(`const p = "${payload}"; run(p);`)).toContain('eye.obfuscation');
  });

  it('flags code decoded and run with new Function', () => {
    expect(ids('new Function(atob(s))();')).toContain('eye.obfuscation');
  });

  it('does not flag a data URI, even a long one', () => {
    expect(ids(`const img = "data:image/png;base64,${payload}";`)).not.toContain('eye.obfuscation');
  });
});

describe('unexpected binary detection', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const binarySignal = (files: FileEntry[]): Signal | undefined =>
    scanFiles(files, NOW).find((s) => s.id === 'eye.unexpected_binary');

  it('flags a .node file with the path as evidence', () => {
    const signal = binarySignal([{ path: 'build/addon.node', text: '' }]);
    expect(signal?.organ).toBe('eye');
    expect(signal?.evidence.map((e) => e.value)).toEqual(['build/addon.node']);
    expect(signal?.evidence[0]?.observedAt).toBe(NOW.toISOString());
  });

  it('does not flag a .txt file', () => {
    expect(binarySignal([{ path: 'notes.txt', text: 'hello' }])).toBeUndefined();
  });

  it('flags an extensionless file with ELF magic bytes read from disk', async () => {
    const root = await mkdtemp(join(tmpdir(), 'phantom-eye-bin-'));
    tempDirs.push(root);
    const pkgDir = join(root, 'eye', 'tmp-bin-lib');
    await mkdir(pkgDir, { recursive: true });
    // Bytes only: the file is sniffed for its first 4 bytes and never run.
    await writeFile(join(pkgDir, 'helper'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]));
    await writeFile(join(pkgDir, 'notes.txt'), 'plain text');

    const signals = await eyeProvider.collect(refFor('tmp-bin-lib'), { ...ctx, fixturesDir: root });
    const signal = signals.find((s) => s.id === 'eye.unexpected_binary');
    expect(signal?.organ).toBe('eye');
    expect(signal?.evidence.map((e) => e.value)).toEqual(['helper']);
    expect(signal?.evidence[0]?.observedAt).toBe(ctx.now.toISOString());
  });

  // Review: a real native addon is not valid UTF-8, so the text reader alone would drop it.
  it('flags a .node file from disk even when it is not valid text', async () => {
    const root = await mkdtemp(join(tmpdir(), 'phantom-eye-bin-'));
    tempDirs.push(root);
    const pkgDir = join(root, 'eye', 'tmp-addon-lib');
    await mkdir(join(pkgDir, 'build'), { recursive: true });
    await writeFile(join(pkgDir, 'build', 'addon.node'), Buffer.from([0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28]));
    const signals = await eyeProvider.collect(refFor('tmp-addon-lib'), { ...ctx, fixturesDir: root });
    const signal = signals.find((s) => s.id === 'eye.unexpected_binary');
    expect(signal?.evidence.map((e) => e.value)).toEqual(['build/addon.node']);
  });
});
