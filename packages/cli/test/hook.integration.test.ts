import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// Runs the real hook entry point as a child process, as Kiro does.
function runHook(payload: string) {
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', 'packages/cli/src/hook.ts'],
    {
      cwd: REPO_ROOT,
      input: payload,
      encoding: 'utf8',
      env: { ...process.env, PHANTOM_DEMO: '1' },
      timeout: 30_000,
    },
  );
}

describe('hook.ts integration', () => {
  it('blocks a ghost install with exit 2', () => {
    const result = runHook(
      JSON.stringify({ tool_input: { command: 'npm install react-codeshift' } }),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('BLOCK');
    expect(result.stderr).toContain('Ghost');
    expect(result.stderr).toContain('react-codeshift');
    // TODO after S3 merge: assert jscodeshift suggestion
  }, 40_000);

  it('lets a non-install command through silently', () => {
    const result = runHook(JSON.stringify({ tool_input: { command: 'ls' } }));
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
  }, 40_000);
});
