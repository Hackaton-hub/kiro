import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Action } from '@phantom/core';
import { runManifestHook } from '../src/manifestHook.js';
import { fakeCheck } from './scanHelpers.js';

const event = (toolInput: unknown, cwd = '/work'): string =>
  JSON.stringify({ hook_event_name: 'postToolUse', cwd, tool_name: 'write', tool_input: toolInput });
const deps = (actions: Record<string, Action> = {}, content = '{"dependencies":{"demo-a-lib":"1"}}') => {
  const fake = fakeCheck(actions);
  const reads: string[] = [];
  return {
    fake,
    reads,
    deps: {
      check: fake.check,
      demo: false,
      readFile: async (path: string) => {
        reads.push(path);
        return content;
      },
    },
  };
};

describe('hook file', () => {
  const hooks = JSON.parse(readFileSync(resolve(__dirname, '../../../.kiro/hooks/phantom-manifest.json'), 'utf8')) as {
    version: string;
    hooks: Array<Record<string, unknown> & { action: { type: string; command: string } }>;
  };

  it('uses the format of phantom-gate.json with a shell command action, never an agent action', () => {
    const gate = JSON.parse(readFileSync(resolve(__dirname, '../../../.kiro/hooks/phantom-gate.json'), 'utf8')) as typeof hooks;
    expect(hooks.version).toBe(gate.version);
    for (const hook of hooks.hooks) {
      expect(hook.action.type).toBe('command');
      expect(Object.keys(hook).sort()).toEqual(Object.keys(gate.hooks[0] as object).concat('matcher').sort());
    }
  });

  it('is enabled live, runs after a write, and has a disabled demo twin', () => {
    const [live, demo] = hooks.hooks;
    expect(live).toMatchObject({ name: 'phantom-manifest', trigger: 'PostToolUse', matcher: 'write', enabled: true });
    expect(live?.action.command).toContain('manifestHook.ts');
    expect(demo).toMatchObject({ name: 'phantom-manifest-demo', enabled: false });
    expect(demo?.action.command).toContain('phantom-demo.env');
  });
});

describe('runManifestHook', () => {
  it('scans the written manifest, resolving its path against the event cwd', async () => {
    const d = deps({ 'demo-a-lib': 'BLOCK' });
    const r = await runManifestHook(event({ path: 'app/package.json' }), d.deps);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('✗ BLOCK');
    expect(r.stderr).toContain('PHANTOM IMPORTS');
    expect(d.reads[0]).toBe(resolve('/work', 'app/package.json'));
  });

  it('passes a REVIEW through as exit 1', async () => {
    const r = await runManifestHook(event({ path: 'package.json' }), deps({ 'demo-a-lib': 'REVIEW' }).deps);
    expect(r.exitCode).toBe(1);
  });

  it('stays silent with exit 0 when everything is ALLOW', async () => {
    expect(await runManifestHook(event({ path: 'package.json' }), deps().deps)).toEqual({ exitCode: 0, stderr: '' });
  });

  it.each([
    ['requirements.txt', 'demo-a-lib==1\n'],
    ['requirements-dev.txt', 'demo-a-lib==1\n'],
    ['pyproject.toml', '[project]\ndependencies = ["demo-a-lib"]\n'],
  ])('also scans %s', async (name, content) => {
    const d = deps({ 'demo-a-lib': 'BLOCK' }, content);
    expect((await runManifestHook(event({ path: name }), d.deps)).exitCode).toBe(2);
  });

  it('reads file_path for the code tool', async () => {
    const d = deps();
    await runManifestHook(event({ file_path: 'package.json' }), d.deps);
    expect(d.reads).toHaveLength(1);
  });

  it.each([
    [{ path: 'src/index.ts' }],
    [{ path: 'README.md' }],
    [{ path: 'node_modules/left-pad/package.json' }],
    [{ path: 'a\\node_modules\\x\\package.json' }],
    [{ command: 'ls' }],
    [{}],
    [null],
  ])('ignores %j with exit 0 and no scan', async (input) => {
    const d = deps({ 'demo-a-lib': 'BLOCK' });
    expect(await runManifestHook(event(input), d.deps)).toEqual({ exitCode: 0, stderr: '' });
    expect(d.fake.calls).toHaveLength(0);
  });

  it('warns with exit 1 when the input is not JSON', async () => {
    const r = await runManifestHook('not json', deps().deps);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain('could not read the hook input');
  });

  it('reports exit 3 when the manifest cannot be read or parsed', async () => {
    const d = deps({}, '{ broken');
    const r = await runManifestHook(event({ path: 'package.json' }), d.deps);
    expect(r.exitCode).toBe(3);
    expect(r.stderr).not.toBe('');
  });

  it('never throws and is silent for non-manifest paths, whatever the input', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), async (text) => {
        const r = await runManifestHook(text, deps().deps);
        expect(typeof r.exitCode).toBe('number');
        expect(typeof r.stderr).toBe('string');
      }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.string({ maxLength: 30 }).filter((s) => !/package\.json|pyproject\.toml|requirements/i.test(s)),
        async (path) => {
          const d = deps({ 'demo-a-lib': 'BLOCK' });
          expect(await runManifestHook(event({ path }), d.deps)).toEqual({ exitCode: 0, stderr: '' });
          expect(d.fake.calls).toHaveLength(0);
        },
      ),
    );
  });
});
