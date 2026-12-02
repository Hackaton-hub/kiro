import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { check, inferKind } from '@phantom/core';
import { runScan } from './scan.js';
import type { ScanDeps } from './scan.js';

export interface ManifestHookDeps {
  check: ScanDeps['check'];
  demo: boolean;
  readFile?: ScanDeps['readFile'];
}

export interface ManifestHookResult {
  exitCode: number; // scan exit codes: 0, 1 (REVIEW), 2 (BLOCK), 3 (cannot scan)
  stderr: string;
}

// Kiro sends the written file in tool_input. The write tool uses `path`; the code
// tool (also in the "write" group) uses `file_path`.
function extractPath(stdinText: string): { cwd?: string; path?: string } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdinText);
  } catch {
    return undefined;
  }
  const event = parsed as { cwd?: unknown; tool_input?: Record<string, unknown> } | null;
  const input = event?.tool_input;
  const path = [input?.path, input?.file_path, input?.filePath].find((p) => typeof p === 'string' && p !== '');
  const out: { cwd?: string; path?: string } = {};
  if (typeof event?.cwd === 'string') out.cwd = event.cwd;
  if (typeof path === 'string') out.path = path;
  return out;
}

/** Dependencies of installed packages are not ours to scan. */
function insideNodeModules(path: string): boolean {
  return path.split(/[\\/]/).includes('node_modules');
}

/** postToolUse hook: scans the manifest that was just written. Never throws. */
export async function runManifestHook(stdinText: string, deps: ManifestHookDeps): Promise<ManifestHookResult> {
  try {
    const event = extractPath(stdinText);
    if (event === undefined) {
      return { exitCode: 1, stderr: 'Phantom could not read the hook input, so the manifest was not scanned.' };
    }
    if (event.path === undefined || inferKind(event.path) === undefined || insideNodeModules(event.path)) {
      return { exitCode: 0, stderr: '' };
    }
    const full = resolve(event.cwd ?? process.cwd(), event.path);
    const scanDeps: ScanDeps = { check: deps.check, color: false };
    if (deps.readFile !== undefined) scanDeps.readFile = deps.readFile;
    const result = await runScan({ path: full, json: false, demo: deps.demo }, scanDeps);
    if (result.exitCode === 0) return { exitCode: 0, stderr: '' };
    // Exit 0 output is not shown by Kiro, so everything goes to stderr.
    return { exitCode: result.exitCode, stderr: `${result.stdout}${result.stderr}`.trimEnd() };
  } catch {
    return { exitCode: 1, stderr: 'Phantom could not scan this manifest. Check it by hand before installing.' };
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const { exitCode, stderr } = await runManifestHook(await readStdin(), {
    check,
    demo: process.env.PHANTOM_DEMO === '1',
  });
  if (stderr !== '') process.stderr.write(`${stderr}\n`);
  process.exitCode = exitCode;
}

// Run only when launched directly, so importing this module never reads stdin.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    process.stderr.write('Phantom could not scan this manifest. Check it by hand before installing.\n');
    process.exitCode = 1;
  });
}
