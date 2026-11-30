import { expect, it } from 'vitest';
import { main } from '../src/index.js';
it('runs', async () => {
  // A usage error needs no network and returns exit code 3.
  await expect(main(['bogus', 'x'])).resolves.toBe(3);
});
