import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildRef } from '../src/buildRef.js';
import { parseManifest, inferKind, type ManifestKind } from '../src/parseManifest.js';

describe('buildRef', () => {
  it('normalizes with the core function and sets source mcp', () => {
    const r = buildRef({ ecosystem: 'pypi', name: 'Flask_Login', intent: ' login ' });
    expect(r).toEqual({
      ok: true,
      ref: { ecosystem: 'pypi', name: 'Flask_Login', normalizedName: 'flask-login', source: 'mcp', intent: 'login' },
    });
  });

  it('splits an inline version when none is given', () => {
    const r = buildRef({ ecosystem: 'npm', name: '@scope/pkg@1.2.3' });
    expect(r.ok && r.ref.name).toBe('@scope/pkg');
    expect(r.ok && r.ref.version).toBe('1.2.3');
  });

  it('keeps the explicit version over the inline one', () => {
    const r = buildRef({ ecosystem: 'npm', name: 'left-pad@1.0.0', version: '2.0.0' });
    expect(r.ok && r.ref.version).toBe('2.0.0');
  });

  it.each([
    [{ ecosystem: 'yarn', name: 'x' }],
    [{ ecosystem: 'npm', name: '' }],
    [{ ecosystem: 'npm', name: '   ' }],
    [{ ecosystem: 'npm', name: '@1.0.0' }],
    [{ ecosystem: 'npm', name: 42 }],
  ])('rejects %j', (input) => {
    expect(buildRef(input).ok).toBe(false);
  });

  it('property: never throws, and a ref always has a non-empty normalizedName', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (ecosystem, name, version) => {
        const r = buildRef({ ecosystem, name, version });
        if (r.ok) expect(r.ref.normalizedName).not.toBe('');
      }),
    );
  });
});

describe('parseManifest package.json', () => {
  it('reads dependencies and devDependencies', () => {
    const content = JSON.stringify({
      dependencies: { react: '^18.0.0', 'demo-ghost-lib': '*' },
      devDependencies: { vitest: '^2.0.0' },
    });
    const r = parseManifest(content, 'package.json');
    expect(r).toMatchObject({ ok: true, ecosystem: 'npm' });
    expect(r.ok && r.entries).toEqual([
      { name: 'react', version: '^18.0.0' },
      { name: 'demo-ghost-lib', version: '*' },
      { name: 'vitest', version: '^2.0.0' },
    ]);
  });

  it('skips non-registry sources and lists them', () => {
    const content = JSON.stringify({
      dependencies: { a: 'workspace:*', b: 'file:../b', c: 'git+https://x/y.git', d: 'user/repo', e: '1.0.0' },
    });
    const r = parseManifest(content, 'package.json');
    expect(r.ok && r.entries.map((e) => e.name)).toEqual(['e']);
    expect(r.ok && r.skipped.map((s) => s.name)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('checks the real package behind an npm: alias', () => {
    const r = parseManifest(JSON.stringify({ dependencies: { mine: 'npm:real-pkg@^1.0.0' } }), 'package.json');
    expect(r.ok && r.entries).toEqual([{ name: 'real-pkg', version: '^1.0.0' }]);
  });

  it('returns an error for invalid JSON or a bad shape', () => {
    expect(parseManifest('{nope', 'package.json').ok).toBe(false);
    expect(parseManifest('[]', 'package.json').ok).toBe(false);
    expect(parseManifest('{"dependencies": []}', 'package.json').ok).toBe(false);
  });

  it('returns no entries when there are no dependencies', () => {
    expect(parseManifest('{}', 'package.json')).toMatchObject({ ok: true, entries: [] });
  });
});

describe('parseManifest requirements.txt', () => {
  it('ignores comments, options, blanks, URLs and paths', () => {
    const content = [
      '# full comment',
      '',
      '-r other.txt',
      '--index-url https://example.org/simple',
      'requests==2.31.0  # inline',
      'Flask_Login>=0.6 ; python_version >= "3.9"',
      'numpy',
      'pkg @ https://example.org/pkg.zip',
      './local/dir',
      'django \\',
      '   >=4.0',
      'six --hash=sha256:abc',
    ].join('\n');
    const r = parseManifest(content, 'requirements.txt');
    expect(r.ok && r.entries.map((e) => e.name)).toEqual(['requests', 'Flask_Login', 'numpy', 'django', 'six']);
    expect(r.ok && r.entries[0]).toEqual({ name: 'requests', version: '==2.31.0' });
    expect(r.ok && r.skipped.length).toBe(2);
  });

  it('handles CRLF line endings', () => {
    const r = parseManifest('a==1\r\nb\r\n', 'requirements.txt');
    expect(r.ok && r.entries.map((e) => e.name)).toEqual(['a', 'b']);
  });
});

describe('parseManifest pyproject.toml', () => {
  it('reads [project].dependencies only', () => {
    const content = [
      '[build-system]',
      'requires = ["setuptools"]',
      '',
      '[project]',
      'name = "demo"',
      'dependencies = [',
      '  "requests>=2.0",  # http',
      '  "Flask-Login",',
      "  'numpy[extra]==1.0; python_version>\"3.8\"',",
      ']',
      '',
      '[project.optional-dependencies]',
      'dev = ["pytest"]',
      '',
      '[tool.other]',
      'dependencies = ["not-a-dep"]',
    ].join('\n');
    const r = parseManifest(content, 'pyproject.toml');
    expect(r.ok && r.entries.map((e) => e.name)).toEqual(['requests', 'Flask-Login', 'numpy']);
  });

  it('reads a single-line array', () => {
    const r = parseManifest('[project]\ndependencies = ["a", "b==1"]\n', 'pyproject.toml');
    expect(r.ok && r.entries).toEqual([{ name: 'a' }, { name: 'b', version: '==1' }]);
  });

  it('returns no entries without a [project] table', () => {
    expect(parseManifest('[tool.x]\na = 1\n', 'pyproject.toml')).toMatchObject({ ok: true, entries: [] });
  });
});

describe('parseManifest properties', () => {
  it('never throws and only returns names found in the text (any content, any kind)', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 400 }),
        fc.constantFrom<ManifestKind>('package.json', 'requirements.txt', 'pyproject.toml'),
        (content, kind) => {
          const r = parseManifest(content, kind);
          if (r.ok) for (const e of r.entries) expect(content).toContain(e.name);
        },
      ),
    );
  });

  it('returns exactly the dependency names of a generated package.json', () => {
    const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
    fc.assert(
      fc.property(fc.uniqueArray(name, { maxLength: 8 }), (names) => {
        const deps = Object.fromEntries(names.map((n) => [n, '^1.0.0']));
        const r = parseManifest(JSON.stringify({ dependencies: deps }), 'package.json');
        expect(r.ok && r.entries.map((e) => e.name)).toEqual(names);
      }),
    );
  });

  it('returns exactly the names of a generated requirements.txt', () => {
    const name = fc.stringMatching(/^[a-z][a-z0-9]{0,12}$/);
    fc.assert(
      fc.property(fc.uniqueArray(name, { maxLength: 8 }), (names) => {
        const content = names.map((n) => `${n}>=1.0  # c`).join('\n');
        const r = parseManifest(content, 'requirements.txt');
        expect(r.ok && r.entries.map((e) => e.name)).toEqual(names);
      }),
    );
  });
});

describe('inferKind', () => {
  it('maps file names', () => {
    expect(inferKind('a/b/package.json')).toBe('package.json');
    expect(inferKind('C:\\x\\requirements-dev.txt')).toBe('requirements.txt');
    expect(inferKind('pyproject.toml')).toBe('pyproject.toml');
    expect(inferKind('notes.txt')).toBeUndefined();
  });
});
