import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { runSeance, type SeanceConfig } from '@phantom/core';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

/** Loads `.env` from the repo root. A missing file is fine: runSeance reports a missing key. */
function loadEnv(): void {
  try {
    process.loadEnvFile(resolve(REPO_ROOT, '.env'));
  } catch {
    // No .env file, or unreadable: rely on the existing environment.
  }
}

function readFlag(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === `--${name}`) return args[i + 1] ?? '';
  }
  return undefined;
}

export function parseSeanceArgs(args: string[]): Partial<SeanceConfig> {
  const config: Partial<SeanceConfig> = {};
  const runs = readFlag(args, 'runs');
  if (runs !== undefined) {
    if (!/^[1-9]\d*$/.test(runs)) {
      throw new Error('--runs must be a positive integer.');
    }
    config.runsPerModel = Number(runs);
  }
  const models = readFlag(args, 'models');
  if (models !== undefined) {
    const list = models
      .split(',')
      .map((m) => m.trim())
      .filter((m) => m !== '');
    if (list.length === 0) {
      throw new Error('--models needs at least one model name.');
    }
    config.models = list;
  }
  return config;
}

async function main(): Promise<void> {
  let config: Partial<SeanceConfig>;
  try {
    config = parseSeanceArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 2;
    return;
  }
  loadEnv();
  const result = await runSeance({ config, rootDir: REPO_ROOT });
  if (result.status === 'missing_key') process.exitCode = 1;
}

await main();
