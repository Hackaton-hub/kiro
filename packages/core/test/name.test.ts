import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createNameProvider } from '../src/providers/name.js';
import type { CheckContext, PackageRef, Signal } from '../src/types.js';

const NAME_SOURCE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'providers',
  'name.ts',
);

const NOW = new Date('2026-11-30T00:00:00Z');

function ctx(offline: boolean): CheckContext {
  return { now: NOW, offline, timeoutMs: 4000 };
}

function ref(name: string, ecosystem: PackageRef['ecosystem'] = 'npm'): PackageRef {
  return { ecosystem, name, normalizedName: name, source: 'cli' };
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function provider(popularNpm: string[], confusions: Record<string, string> = {}) {
  return createNameProvider({ popular: { npm: popularNpm, pypi: [] }, confusions });
}

async function collect(
  popularNpm: string[],
  name: string,
  offline = true,
): Promise<Signal[]> {
  return provider(popularNpm).collect(ref(name), ctx(offline));
}

describe('name provider: confusion list', () => {
  it('flags a hashed confusion and suggests the mapped real package', async () => {
    const ghost = 'fictional-ghost-pkg';
    const p = provider(['real-fictional-pkg'], {
      [sha256Hex(`npm:${ghost}`)]: 'real-fictional-pkg',
    });
    const signals = await p.collect(ref(ghost), ctx(true));
    expect(signals).toHaveLength(1);
    expect(signals[0]!.id).toBe('name.lookalike');
    expect(signals[0]!.evidence[0]!.value).toBe('real-fictional-pkg');
  });
});

describe('name provider: edit distance thresholds', () => {
  it('flags distance 1 at 4 characters', async () => {
    const signals = await collect(['wxyz'], 'wxyq');
    expect(signals).toHaveLength(1);
    expect(signals[0]!.evidence[0]!.value).toBe('wxyz');
  });

  it('does not flag distance 1 at 3 characters', async () => {
    expect(await collect(['xyz'], 'xyq')).toEqual([]);
  });

  it('flags distance 2 at 8 characters', async () => {
    const signals = await collect(['plorbnax'], 'plorbxyx');
    expect(signals).toHaveLength(1);
    expect(signals[0]!.evidence[0]!.value).toBe('plorbnax');
  });

  it('does not flag distance 2 at 7 characters', async () => {
    expect(await collect(['plorbna'], 'plorbxy')).toEqual([]);
  });

  it('returns [] for a popular name', async () => {
    expect(await collect(['wxyz', 'wxyq'], 'wxyz')).toEqual([]);
  });
});

describe('name provider: signal shape', () => {
  it('emits a strong name.lookalike signal with a suggested alternative', async () => {
    const [signal] = await collect(['wxyz'], 'wxyq');
    expect(signal).toBeDefined();
    expect(signal!.id).toBe('name.lookalike');
    expect(signal!.organ).toBe('name');
    expect(signal!.strength).toBe('strong');
    expect(signal!.evidence.length).toBeGreaterThanOrEqual(1);
    const evidence = signal!.evidence[0]!;
    expect(evidence.label).toBe('suggested alternative');
    expect(evidence.value).toBe('wxyz');
    expect(evidence.observedAt).toBe(NOW.toISOString());
  });

  it('gives the same result when ctx.offline is true or false', async () => {
    const online = await collect(['wxyz'], 'wxyq', false);
    const offline = await collect(['wxyz'], 'wxyq', true);
    expect(online).toEqual(offline);
    expect(online).toHaveLength(1);
  });
});

describe('name provider: source', () => {
  const source = readFileSync(NAME_SOURCE_PATH, 'utf8');

  it('never reads files', () => {
    expect(source).not.toContain('readFile');
    expect(source).not.toContain('readFileSync');
    expect(source).not.toMatch(/\bfs\b/);
  });

  it('has no import from fs or node:fs', () => {
    expect(source).not.toMatch(/from\s+['"](node:)?fs(\/promises)?['"]/);
    expect(source).not.toMatch(/require\(\s*['"](node:)?fs(\/promises)?['"]\s*\)/);
  });
});
