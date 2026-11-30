import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registryProvider } from '../src/providers/registry.js';
import type { CheckContext, PackageRef } from '../src/types.js';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../demo/fixtures');

const ref: PackageRef = {
  ecosystem: 'npm',
  name: 'demo-snooper-lib',
  normalizedName: 'demo-snooper-lib',
  source: 'cli',
};

const ctx: CheckContext = {
  now: new Date('2026-11-30T00:00:00.000Z'),
  offline: true,
  timeoutMs: 4000,
  fixturesDir: FIXTURES,
};

describe('demo-snooper-lib registry fixture', () => {
  it('emits registry.young and registry.low_downloads, and nothing from the Eye', async () => {
    const signals = await registryProvider.collect(ref, ctx);
    const ids = signals.map((s) => s.id);
    expect(ids).toContain('registry.young');
    expect(ids).toContain('registry.low_downloads');
    expect(ids.some((id) => id.startsWith('eye.'))).toBe(false);
    expect(ids).not.toContain('registry.not_found');
    expect(ids).not.toContain('net.unreachable');
    for (const s of signals) expect(s.evidence.length).toBeGreaterThan(0);
  });
});
