import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, it } from 'vitest';
import { normalize } from '../../src/normalize.js';
import { hashGhost } from '../../src/seance/grimoireBuilder.js';
import type { Ecosystem } from '../../src/types.js';

const NUM_RUNS = 100;

const ecosystem = fc.constantFrom<Ecosystem>('npm', 'pypi');

// Fake names only.
const fakeName = fc
  .array(fc.constantFrom('a', 'b', 'c', '-', '_', '.', '1'), { minLength: 1, maxLength: 8 })
  .map((chars) => `demo${chars.join('')}`);

describe('hashGhost: properties', () => {
  it('is stable, 64-char lowercase hex, and equals sha256(ecosystem:name)', () => {
    // Feature: s4-seance, Property 2: Hash stability
    // **Validates: Requirements 5.3, 5.5, 10.3**
    fc.assert(
      fc.property(ecosystem, fakeName, (eco, name) => {
        const h1 = hashGhost(eco, name);
        const h2 = hashGhost(eco, name);
        const expected = createHash('sha256').update(`${eco}:${name}`).digest('hex');
        return h1 === h2 && /^[0-9a-f]{64}$/.test(h1) && h1 === expected;
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('gives different hashes for different ecosystem/name pairs', () => {
    // Feature: s4-seance, Property 2: Hash stability
    // **Validates: Requirements 5.3, 5.5, 10.3**
    fc.assert(
      fc.property(ecosystem, fakeName, ecosystem, fakeName, (e1, n1, e2, n2) => {
        fc.pre(e1 !== e2 || n1 !== n2);
        return hashGhost(e1, n1) !== hashGhost(e2, n2);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('gives the same hash for equivalent spellings once normalized', () => {
    // Feature: s4-seance, Property 2: Hash stability
    // **Validates: Requirements 5.3, 5.5, 10.3**
    fc.assert(
      fc.property(ecosystem, fakeName, (eco, name) => {
        const variant = eco === 'npm' ? name.toUpperCase() : name.toUpperCase().replace(/[-_.]/g, '_');
        const a = hashGhost(eco, normalize(eco, name));
        const b = hashGhost(eco, normalize(eco, variant));
        return a === b;
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
