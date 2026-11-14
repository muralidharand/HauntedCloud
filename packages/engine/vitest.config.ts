import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Property tests and the 500-node performance tests are slow when the whole suite runs in parallel.
    testTimeout: 30_000,
  },
});
