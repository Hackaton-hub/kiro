import { describe, expect, it } from 'vitest';
import { relevantPath, runTestsOnSave, type RunVitest } from '../tests-on-save.js';

const cwd = process.platform === 'win32' ? 'C:\\repo' : '/repo';
const event = (path: string): string => JSON.stringify({ tool_input: { path } });

describe('tests-on-save', () => {
  it('only reacts to .ts files under packages/ or apps/', () => {
    expect(relevantPath('packages/core/src/a.ts', cwd)).toBe('packages/core/src/a.ts');
    expect(relevantPath('apps/web/src/main.ts', cwd)).toBe('apps/web/src/main.ts');
    expect(relevantPath('packages/core/README.md', cwd)).toBeUndefined();
    expect(relevantPath('scripts/hooks/lib.ts', cwd)).toBeUndefined();
    expect(relevantPath('packages/core/src/types.d.ts', cwd)).toBeUndefined();
    expect(relevantPath('../other/packages/a.ts', cwd)).toBeUndefined();
  });

  it('accepts absolute and Windows-style paths inside the repo', () => {
    const abs = `${cwd}${process.platform === 'win32' ? '\\' : '/'}packages${process.platform === 'win32' ? '\\' : '/'}core${process.platform === 'win32' ? '\\' : '/'}a.ts`;
    expect(relevantPath(abs, cwd)).toBe('packages/core/a.ts');
  });

  it('does not run vitest for a file that is out of scope', () => {
    let calls = 0;
    const run: RunVitest = () => {
      calls += 1;
      return { status: 0, output: '' };
    };
    expect(runTestsOnSave(event('docs/a.md'), run, cwd).exitCode).toBe(0);
    expect(calls).toBe(0);
  });

  it('returns 0 when the related tests pass', () => {
    const run: RunVitest = (rel) => {
      expect(rel).toBe('packages/core/src/a.ts');
      return { status: 0, output: 'ok' };
    };
    expect(runTestsOnSave(event('packages/core/src/a.ts'), run, cwd)).toEqual({ exitCode: 0, stderr: '' });
  });

  it('returns a non-zero code with the output tail when a test fails', () => {
    const output = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    const res = runTestsOnSave(event('packages/core/src/a.ts'), () => ({ status: 1, output }), cwd);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('line 39');
    expect(res.stderr).not.toContain('line 0\n');
  });

  it('treats a vitest that could not run (null status) as a failure', () => {
    const res = runTestsOnSave(event('apps/web/src/a.ts'), () => ({ status: null, output: 'boom' }), cwd);
    expect(res.exitCode).toBe(1);
  });

  it('passes on invalid input without throwing', () => {
    for (const input of ['', 'nope', '{}', 'null']) {
      expect(runTestsOnSave(input, () => ({ status: 1, output: '' }), cwd).exitCode).toBe(0);
    }
  });
});
