import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createHandlers } from '../src/tools.js';
import { buildContext, REPO_ROOT } from '../src/config.js';
import { formatAutopsy } from '../src/formatAutopsy.js';
import { createServer } from '../src/server.js';
import { fakeCheck, makeVerdict, TEST_CTX } from './helpers.js';
import { existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';

function setup(make?: Parameters<typeof fakeCheck>[0], readFile?: (p: string) => Promise<string>) {
  const fake = fakeCheck(make);
  const handlers = createHandlers({ check: fake.check, getContext: () => TEST_CTX, readFile });
  return { fake, handlers };
}

const firstText = (r: { content: { text: string }[] }) => r.content[0]?.text ?? '';

describe('check_package', () => {
  it('returns the Verdict from check() as JSON', async () => {
    const { fake, handlers } = setup();
    const r = await handlers.checkPackage({ ecosystem: 'npm', name: 'demo-ghost-lib', intent: 'codemods' });
    expect(r.isError).toBeUndefined();
    const verdict = JSON.parse(firstText(r));
    expect(verdict.action).toBe('BLOCK');
    expect(fake.calls[0]).toMatchObject({
      name: 'demo-ghost-lib',
      normalizedName: 'demo-ghost-lib',
      source: 'mcp',
      intent: 'codemods',
    });
    expect(fake.contexts[0]).toBe(TEST_CTX);
  });

  it.each([
    [{ ecosystem: 'yarn', name: 'x' }],
    [{ ecosystem: 'npm', name: '' }],
    [{ ecosystem: 'npm' }],
    [{ ecosystem: 'npm', name: 5 }],
    [undefined],
    [null],
  ])('returns a tool error and never calls check for %j', async (args) => {
    const { fake, handlers } = setup();
    const r = await handlers.checkPackage(args);
    expect(r.isError).toBe(true);
    expect(fake.calls).toHaveLength(0);
    expect(firstText(r)).not.toContain('ALLOW');
  });

  it('returns a tool error, not an ALLOW, when check() rejects', async () => {
    const handlers = createHandlers({
      check: async () => {
        throw new Error('boom');
      },
      getContext: () => TEST_CTX,
    });
    const r = await handlers.checkPackage({ ecosystem: 'npm', name: 'x' });
    expect(r.isError).toBe(true);
    expect(firstText(r)).not.toContain('ALLOW');
    expect(firstText(r)).not.toContain('boom');
  });

  it('property: any input yields a result and never throws', async () => {
    const { handlers } = setup();
    await fc.assert(
      fc.asyncProperty(fc.anything(), async (args) => {
        const r = await handlers.checkPackage(args);
        expect(Array.isArray(r.content)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});

describe('check_manifest', () => {
  it('returns one verdict per dependency (package.json content)', async () => {
    const { fake, handlers } = setup();
    const content = JSON.stringify({ dependencies: { a: '1', b: '2' }, devDependencies: { c: '3' } });
    const r = await handlers.checkManifest({ content, kind: 'package.json' });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(firstText(r))).toHaveLength(3);
    expect(fake.calls.map((c) => [c.name, c.version, c.source, c.ecosystem])).toEqual([
      ['a', '1', 'manifest', 'npm'],
      ['b', '2', 'manifest', 'npm'],
      ['c', '3', 'manifest', 'npm'],
    ]);
  });

  it('reads a path and infers the kind', async () => {
    const { fake, handlers } = setup(undefined, async (p) => {
      expect(p).toBe('some/requirements.txt');
      return 'requests==2\n# c\n-r x\nflask\n';
    });
    const r = await handlers.checkManifest({ path: 'some/requirements.txt' });
    expect(JSON.parse(firstText(r))).toHaveLength(2);
    expect(fake.calls.every((c) => c.ecosystem === 'pypi')).toBe(true);
  });

  it('handles pyproject.toml content', async () => {
    const { fake, handlers } = setup();
    const r = await handlers.checkManifest({ content: '[project]\ndependencies = ["a", "b"]', kind: 'pyproject.toml' });
    expect(JSON.parse(firstText(r))).toHaveLength(2);
    expect(fake.calls.map((c) => c.name)).toEqual(['a', 'b']);
  });

  it('reports skipped entries in a second block', async () => {
    const { handlers } = setup();
    const content = JSON.stringify({ dependencies: { a: 'workspace:*', b: '1' } });
    const r = await handlers.checkManifest({ content, kind: 'package.json' });
    expect(JSON.parse(firstText(r))).toHaveLength(1);
    expect(r.content[1]?.text).toContain('a: not installed from the npm registry');
  });

  it('returns [] for a manifest without dependencies', async () => {
    const { handlers } = setup();
    const r = await handlers.checkManifest({ content: '{}', kind: 'package.json' });
    expect(JSON.parse(firstText(r))).toEqual([]);
  });

  it.each([
    [{}],
    [{ path: 'a/package.json', content: '{}', kind: 'package.json' }],
    [{ content: '{}' }],
    [{ content: '{', kind: 'package.json' }],
    [{ content: '{}', kind: 'yarn.lock' }],
    [{ path: 'notes.txt' }],
    [{ path: 3 }],
  ])('returns a tool error and never calls check for %j', async (args) => {
    const { fake, handlers } = setup();
    const r = await handlers.checkManifest(args);
    expect(r.isError).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });

  it('returns a tool error when the file cannot be read', async () => {
    const { fake, handlers } = setup(undefined, async () => {
      throw new Error('ENOENT secret/path');
    });
    const r = await handlers.checkManifest({ path: 'package.json' });
    expect(r.isError).toBe(true);
    expect(firstText(r)).not.toContain('secret');
    expect(fake.calls).toHaveLength(0);
  });

  it('rejects content over 1 MiB and more than 100 dependencies', async () => {
    const { fake, handlers } = setup();
    const big = await handlers.checkManifest({ content: ' '.repeat(1024 * 1024 + 1), kind: 'requirements.txt' });
    expect(big.isError).toBe(true);
    const many = Array.from({ length: 101 }, (_, i) => `p${i}`).join('\n');
    const r = await handlers.checkManifest({ content: many, kind: 'requirements.txt' });
    expect(r.isError).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });

  it('returns a tool error when one check rejects', async () => {
    const handlers = createHandlers({
      check: async () => {
        throw new Error('x');
      },
      getContext: () => TEST_CTX,
    });
    const r = await handlers.checkManifest({ content: 'a\nb', kind: 'requirements.txt' });
    expect(r.isError).toBe(true);
  });

  it('property: never throws on any text and kind', async () => {
    const { handlers } = setup();
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 200 }), fc.constantFrom('package.json', 'requirements.txt', 'pyproject.toml'), async (content, kind) => {
        const r = await handlers.checkManifest({ content, kind });
        expect(Array.isArray(r.content)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});

describe('explain_verdict', () => {
  it('returns Markdown with verdict, reasons, evidence, suggestion and seams', async () => {
    const { handlers } = setup((ref) =>
      makeVerdict(ref, { suggestion: { name: 'demo-healthy-lib', reason: 'Closest existing name.', from: 'name' } }),
    );
    const r = await handlers.explainVerdict({ ecosystem: 'npm', name: 'demo-ghost-lib' });
    expect(r.isError).toBeUndefined();
    const md = firstText(r);
    expect(md).toContain('BLOCK');
    expect(md).toContain('GHOST');
    expect(md).toContain('Not found on the registry.');
    expect(md).toContain('https://registry.npmjs.org/x');
    expect(md).toContain('Did you mean: `demo-healthy-lib` ?');
    expect(md).toContain('Registry: LLM hallucinations × package registries');
  });

  it('returns a tool error on invalid input', async () => {
    const { fake, handlers } = setup();
    const r = await handlers.explainVerdict({ ecosystem: 'npm', name: '' });
    expect(r.isError).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('formatAutopsy', () => {
  const ref = { ecosystem: 'npm' as const, name: 'x', normalizedName: 'x', source: 'mcp' as const };

  it('has no "Did you mean" line without a suggestion', () => {
    expect(formatAutopsy(makeVerdict(ref))).not.toContain('Did you mean');
  });

  it('neutralizes untrusted text', () => {
    const verdict = makeVerdict({ ...ref, name: 'a`b\n# injected' });
    verdict.signals[0]!.evidence[0]!.value = 'x | y\n## Heading <script>';
    const md = formatAutopsy(verdict);
    expect(md).not.toMatch(/^## Heading/m);
    expect(md).not.toMatch(/^# injected/m);
    expect(md).not.toContain('<script>');
  });

  it('property: never throws and always names the action', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        const v = makeVerdict(ref, { headline: a, reasons: [b] });
        expect(formatAutopsy(v)).toContain('BLOCK');
      }),
    );
  });
});

describe('buildContext', () => {
  it('is offline with the repo fixtures when PHANTOM_DEMO is "1"', () => {
    const ctx = buildContext({ PHANTOM_DEMO: '1' });
    expect(ctx.offline).toBe(true);
    expect(isAbsolute(ctx.fixturesDir ?? '')).toBe(true);
    expect(ctx.fixturesDir).toBe(join(REPO_ROOT, 'demo', 'fixtures'));
    expect(existsSync(join(ctx.fixturesDir ?? '', 'registry'))).toBe(true);
  });

  it.each([{ PHANTOM_DEMO: '0' }, { PHANTOM_DEMO: 'true' }, {}])('is online for %j', (env) => {
    const ctx = buildContext(env);
    expect(ctx.offline).toBe(false);
    expect(ctx.fixturesDir).toBeUndefined();
  });
});

describe('server', () => {
  it('registers the three tools without starting stdio', () => {
    const { handlers } = setup();
    expect(() => createServer(handlers)).not.toThrow();
  });
});
