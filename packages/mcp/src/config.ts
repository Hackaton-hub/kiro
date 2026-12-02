import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { CheckContext } from '@phantom/core';

// Resolved from this file, not from the working directory: Kiro starts the server
// from any folder.
export const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
export const DEFAULT_TIMEOUT_MS = 4000;
// Same fixed date as the CLI demo, so fixtures age the same way on every surface.
export const DEMO_NOW = new Date('2026-11-30T00:00:00Z');

export function buildContext(env: Record<string, string | undefined>): CheckContext {
  if (env['PHANTOM_DEMO'] === '1') {
    return {
      now: DEMO_NOW,
      offline: true,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      fixturesDir: resolve(REPO_ROOT, 'demo/fixtures'),
    };
  }
  return { now: new Date(), offline: false, timeoutMs: DEFAULT_TIMEOUT_MS };
}
