import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalize } from '../src/normalize.js';
import type { Ecosystem } from '../src/types.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function readJson(rel: string): unknown {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

const popularNpm = readJson('data/popular-npm.json');
const popularPypi = readJson('data/popular-pypi.json');
const confusions = readJson('data/known-confusions.json');

function expectPopularList(list: unknown, ecosystem: Ecosystem, min: number, max: number): void {
  expect(Array.isArray(list)).toBe(true);
  const names = list as unknown[];
  expect(names.length).toBeGreaterThanOrEqual(min);
  expect(names.length).toBeLessThanOrEqual(max);
  for (const name of names) {
    expect(typeof name).toBe('string');
    expect(name).not.toBe('');
    expect(normalize(ecosystem, name)).toBe(name);
  }
  expect(new Set(names).size).toBe(names.length);
}

describe('reference data shape', () => {
  it('popular-npm.json holds about 200 normalized, unique names', () => {
    expectPopularList(popularNpm, 'npm', 150, 260);
  });

  it('popular-pypi.json holds about 100 normalized, unique names', () => {
    expectPopularList(popularPypi, 'pypi', 70, 150);
  });

  it('known-confusions.json maps sha256 keys to string names, one npm entry', () => {
    expect(confusions).not.toBeNull();
    expect(typeof confusions).toBe('object');
    expect(Array.isArray(confusions)).toBe(false);
    const entries = Object.entries(confusions as Record<string, unknown>);
    expect(entries).toHaveLength(1);
    for (const [key, value] of entries) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(typeof value).toBe('string');
      expect(value).not.toBe('');
    }
  });

  it('the confusion target is a real popular npm package', () => {
    const [target] = Object.values(confusions as Record<string, string>);
    expect(popularNpm as string[]).toContain(target);
  });
});

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.vite', '.turbo']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

// Splits on characters that cannot be part of a package name, then also on
// '/' and '@' so a name embedded in a path or URL is still tested.
function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const coarse of text.split(/[^A-Za-z0-9@/._-]+/)) {
    if (coarse === '') continue;
    out.add(coarse);
    for (const fine of coarse.split(/[/@]+/)) {
      if (fine !== '') out.add(fine);
    }
  }
  return out;
}

describe('confused name never appears in plaintext', () => {
  it('no token under data/, packages/ or .kiro/specs/s3-judge/ hashes to a confusion key', () => {
    const keys = new Set(Object.keys(confusions as Record<string, unknown>));
    const offenders: string[] = [];
    let scanned = 0;

    for (const base of ['data', 'packages', join('.kiro', 'specs', 's3-judge')]) {
      for (const file of walk(join(ROOT, base))) {
        if (statSync(file).size > MAX_FILE_BYTES) continue;
        scanned += 1;
        const text = readFileSync(file, 'utf8');
        for (const token of tokens(text)) {
          const normalized = normalize('npm', token);
          if (normalized !== '' && keys.has(sha256Hex(`npm:${normalized}`))) {
            offenders.push(relative(ROOT, file));
            break;
          }
        }
      }
    }

    expect(scanned).toBeGreaterThan(0);
    // File paths only: the offending token is never printed.
    expect(offenders).toEqual([]);
  });
});
