import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { PASS, isEntry, normalizePath, parseEvent, runMain, type HookResult } from './lib.js';

export type RunVitest = (relPath: string) => { status: number | null; output: string };

/** Repo-relative path (forward slashes) if the file is a .ts file under packages/ or apps/. */
export function relevantPath(path: string, cwd: string): string | undefined {
  const rel = normalizePath(relative(cwd, resolve(cwd, path)));
  if (rel.startsWith('..')) return undefined;
  if (!/^(packages|apps)\/.+\.ts$/.test(rel)) return undefined;
  if (rel.includes('/node_modules/') || rel.endsWith('.d.ts')) return undefined;
  return rel;
}

// Calls the local vitest entry with node, so there is no shell and no network.
export const defaultRunVitest: RunVitest = (relPath) => {
  const bin = resolve(process.cwd(), 'node_modules', 'vitest', 'vitest.mjs');
  if (!existsSync(bin)) return { status: null, output: 'vitest is not installed. Run pnpm install.' };
  const res = spawnSync(process.execPath, [bin, 'related', relPath, '--run', '--passWithNoTests'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 110_000,
  });
  return { status: res.status, output: `${res.stdout ?? ''}${res.stderr ?? ''}` };
};

function tail(text: string, lines: number): string {
  return text.trimEnd().split(/\r?\n/).slice(-lines).join('\n');
}

export function runTestsOnSave(stdinText: string, run: RunVitest = defaultRunVitest, cwd = process.cwd()): HookResult {
  const event = parseEvent(stdinText);
  if (event.path === undefined) return PASS;
  const rel = relevantPath(event.path, cwd);
  if (rel === undefined) return PASS;
  const { status, output } = run(rel);
  if (status === 0) return PASS;
  return { exitCode: 1, stderr: `TESTS ON SAVE · tests related to ${rel} failed.\n${tail(output, 15)}` };
}

if (isEntry(import.meta.url)) {
  // Advisory: if the hook itself crashes, it reports nothing and does not block.
  void runMain((text) => runTestsOnSave(text), PASS);
}
