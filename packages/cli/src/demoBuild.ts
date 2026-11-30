import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { check, normalize, type CheckContext, type Ecosystem, type PackageRef } from '@phantom/core';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

export const DEFAULT_FIXTURES_DIR = join(REPO_ROOT, 'demo', 'fixtures');
export const DEFAULT_OUT_DIR = join(REPO_ROOT, 'demo', 'verdicts');
export const DEMO_NOW = new Date('2026-11-30T00:00:00Z');

const FIXTURE_NAME = /^(npm|pypi)__(.+)\.json$/;

/**
 * Pre-computes one verdict per prefixed registry fixture, offline.
 * Returns the written file paths. Unprefixed fixtures are skipped.
 */
export async function buildDemoVerdicts(
  fixturesDir: string = DEFAULT_FIXTURES_DIR,
  outDir: string = DEFAULT_OUT_DIR,
  now: Date = DEMO_NOW,
): Promise<string[]> {
  const files = (await readdir(join(fixturesDir, 'registry'))).filter((f) => FIXTURE_NAME.test(f)).sort();
  await mkdir(outDir, { recursive: true });

  const written: string[] = [];
  for (const file of files) {
    const match = FIXTURE_NAME.exec(file);
    if (!match) continue;
    const ecosystem = match[1] as Ecosystem;
    const name = match[2] as string;
    const ref: PackageRef = {
      ecosystem,
      name,
      normalizedName: normalize(ecosystem, name),
      source: 'web',
    };
    const ctx: CheckContext = { now, offline: true, timeoutMs: 4000, fixturesDir };
    const verdict = await check(ref, ctx);
    const target = join(outDir, `${ecosystem}__${name}.json`);
    await writeFile(target, JSON.stringify(verdict, null, 2) + '\n', 'utf8');
    written.push(target);
  }
  return written;
}

async function main(): Promise<void> {
  const written = await buildDemoVerdicts();
  console.log(`Wrote ${written.length} demo verdicts to ${DEFAULT_OUT_DIR}`);
}

// Run only when launched directly, so importing this module never writes anything.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  });
}
