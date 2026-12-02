import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'api/**/*.test.ts', 'scripts/**/*.test.ts'],
    testTimeout: 20000,
  },
});