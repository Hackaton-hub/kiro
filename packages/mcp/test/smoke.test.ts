import { expect, it } from 'vitest';
import { listSources } from '../src/index.js';
it('runs', async () => {
  // Offline without fixtures is unverifiable, never "no signal".
  const signals = await listSources();
  expect(signals.map((s) => s.id)).toEqual(['net.unreachable']);
});
