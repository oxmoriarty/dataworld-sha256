import { defineConfig } from 'vitest/config';

/** Node graph benchmarks (P4.3). Run with `npm run bench:graph`; excluded from `npm test`. */
export default defineConfig({
  test: { include: ['src/testing/graph-fixtures/*.bench.ts'], testTimeout: 120_000 },
});
