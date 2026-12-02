import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluateRegistry } from '../../src/providers/registry.js';
import type { Ecosystem, PackageRef } from '../../src/types.js';

// Issue #63: PyPI exact versions are compared with PEP 440 equality, not as raw strings.

const NOW = new Date('2026-11-30T10:00:00.000Z');

function ref(ecosystem: Ecosystem, version: string): PackageRef {
  return { ecosystem, name: 'requests', normalizedName: 'requests', version, source: 'cli' };
}

function body(ecosystem: Ecosystem, keys: string[]): unknown {
  const table = Object.fromEntries(keys.map((k) => [k, ecosystem === 'npm' ? {} : []]));
  return ecosystem === 'npm' ? { versions: table } : { releases: table };
}

function isMissing(ecosystem: Ecosystem, keys: string[], version: string): boolean {
  const signals = evaluateRegistry(ref(ecosystem, version), { status: 200, body: body(ecosystem, keys) }, NOW, 'test');
  return signals.some((s) => s.id === 'registry.version_missing');
}

describe('registry provider: PEP 440 exact versions (issue #63)', () => {
  it.each<[string[], string]>([
    [['2.31.0'], '==2.31'],
    [['2.31.0'], '2.31'],
    [['2.31'], '==2.31.0'],
    [['1'], '==1.0'],
    [['1.0'], '==1'],
    [['1.0.0'], '==1'],
    [['2.31.0'], '==v2.31'],
    [['v2.31'], '==2.31.0'],
    [['2.31.0'], '== 2.31'],
    [['2.31rc1'], '==2.31.0rc1'],
    [['2.31.post1'], '==2.31.0.post1'],
    [['1!2.0'], '==1!2'],
    [['0!2.0'], '==2'],
    [['2.31.0+local.1'], '==2.31+local.1'],
    [['2.31.0'], '===2.31.0'],
  ])('releases %j contain %s', (keys, version) => {
    expect(isMissing('pypi', keys, version)).toBe(false);
  });

  it.each<[string[], string]>([
    [['2.31.0'], '==2.31.1'],
    [['2.31.0'], '2.31.1'],
    [['2.31.0'], '==2.31rc1'],
    [['2.31rc1'], '==2.31'],
    [['2.31.0'], '==2.31.post1'],
    [['2.31.post1'], '==2.31'],
    [['2.31.0'], '==2.31.dev0'],
    [['2.31.dev0'], '==2.31'],
    [['2.0'], '==1!2.0'],
    [['1!2.0'], '==2.0'],
    [['2.31.0'], '==2.31+local'],
    [['2.31+local'], '==2.31'],
    [['2.31.0'], '===2.31'],
    [['2.31'], '===2.31.0'],
  ])('releases %j do not contain %s', (keys, version) => {
    expect(isMissing('pypi', keys, version)).toBe(true);
  });

  it('npm keeps the strict string comparison', () => {
    expect(isMissing('npm', ['1.0'], '1.0.0')).toBe(true);
    expect(isMissing('npm', ['1.0.0'], '1.0.0')).toBe(false);
    expect(isMissing('npm', ['1.0.0'], '1.0.1')).toBe(true);
  });

  it('unrecognized PyPI text keeps the strict string comparison', () => {
    expect(isMissing('pypi', ['not.a-version_x'], '==not.a-version_x')).toBe(false);
    expect(isMissing('pypi', ['not.a-version_x'], '==not.a-version_x.0')).toBe(true);
  });

  const releaseArb = fc.array(fc.nat({ max: 40 }), { minLength: 1, maxLength: 4 });
  const suffixArb = fc.constantFrom('', 'rc1', 'a2', 'b0', '.post1', '.dev3', '+local.7');
  const epochArb = fc.constantFrom('', '1!');
  const prefixArb = fc.constantFrom('', 'v');
  const opArb = fc.constantFrom('==', '');
  const zerosArb = fc.integer({ min: 1, max: 3 });
  const spell = (epoch: string, release: number[], suffix: string, zeros = 0): string =>
    `${epoch}${[...release, ...Array<number>(zeros).fill(0)].join('.')}${suffix}`;

  it('Property: appending ".0" to the release segment never changes the result', () => {
    const versionArb = fc.tuple(epochArb, releaseArb, suffixArb);
    fc.assert(
      fc.property(
        fc.array(versionArb, { maxLength: 4 }),
        versionArb,
        opArb,
        prefixArb,
        zerosArb,
        (published, [epoch, release, suffix], op, prefix, zeros) => {
          const keys = published.map(([e, r, s]) => spell(e, r, s));
          const plain = `${op}${prefix}${spell(epoch, release, suffix)}`;
          const padded = `${op}${prefix}${spell(epoch, release, suffix, zeros)}`;
          expect(isMissing('pypi', keys, padded)).toBe(isMissing('pypi', keys, plain));
        },
      ),
    );
  });

  it('Property: a padded spelling is found, changing one release number is not', () => {
    fc.assert(
      fc.property(
        epochArb,
        releaseArb,
        suffixArb,
        zerosArb,
        fc.nat(),
        fc.integer({ min: 1, max: 9 }),
        (epoch, release, suffix, zeros, rawIndex, delta) => {
          const keys = [spell(epoch, release, suffix)];
          expect(isMissing('pypi', keys, `==${spell(epoch, release, suffix, zeros)}`)).toBe(false);
          const changed = [...release];
          const i = rawIndex % changed.length;
          changed[i] = (changed[i] ?? 0) + delta;
          expect(isMissing('pypi', keys, `==${spell(epoch, changed, suffix)}`)).toBe(true);
          expect(isMissing('pypi', keys, `==${spell(epoch, changed, suffix, zeros)}`)).toBe(true);
        },
      ),
    );
  });
});
