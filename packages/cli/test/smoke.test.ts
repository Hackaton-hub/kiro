import { expect, it } from 'vitest';
import { main } from '../src/index.js';
it('runs', async () => {
  await expect(main()).resolves.toBe(1) // offline without fixtures: one net.unreachable signal;
});
