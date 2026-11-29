import fc from 'fast-check';
import { describe, it } from 'vitest';
import {
  buildGrimoire,
  hashGhost,
  type GhostObservation,
} from '../../src/seance/grimoireBuilder.js';
import type { Ecosystem } from '../../src/types.js';

const NUM_RUNS = 100;
const NOW = '2026-11-26T00:00:00.000Z';

// Small pools so the same ghost is observed several times by several models.
// Fake names only.
const observation: fc.Arbitrary<GhostObservation> = fc.record({
  ecosystem: fc.constantFrom<Ecosystem>('npm', 'pypi'),
  normalizedName: fc.constantFrom('demo-ghost-a', 'demo-ghost-b', 'demo-ghost-c', 'demo-ghost-d'),
  model: fc.constantFrom('model-a', 'model-b', 'model-c'),
  observedAt: fc
    .integer({ min: 0, max: 30 })
    .map((d) => new Date(Date.UTC(2026, 10, 1 + d)).toISOString()),
});

describe('buildGrimoire: per-model counts', () => {
  it('count equals the observations of that ghost, models is exactly the set that saw it', () => {
    // Feature: s4-seance, Property 3: Per-model count consistency
    // **Validates: Requirements 5.6, 10.3**
    fc.assert(
      fc.property(fc.array(observation, { maxLength: 40 }), (observations) => {
        const file = buildGrimoire(observations, NOW);

        return file.entries.every((entry) => {
          const matching = observations.filter(
            (o) => hashGhost(o.ecosystem, o.normalizedName) === entry.hash,
          );
          const perModel = new Map<string, number>();
          for (const o of matching) perModel.set(o.model, (perModel.get(o.model) ?? 0) + 1);
          const sum = [...perModel.values()].reduce((a, b) => a + b, 0);
          const expectedModels = [...perModel.keys()].sort();
          const actualModels = [...entry.models].sort();

          return (
            entry.count === sum &&
            actualModels.length === expectedModels.length &&
            actualModels.every((m, i) => m === expectedModels[i])
          );
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
