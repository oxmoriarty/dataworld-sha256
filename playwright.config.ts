import { defineConfig } from '@playwright/test';

/**
 * Offline shell tests (P1.6). They run against the production build: global setup runs
 * `npm run build`, and each test serves a private copy of `dist/` from a local static server.
 * The specs live in `e2e/` so Vitest never picks them up.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  // The Explorer scale benchmark (P5.8) is slow; it runs with `npm run bench:explorer`.
  testIgnore: process.env.DW_BENCH_EXPLORER === '1' ? [] : ['**/explorer-scale.spec.ts'],
  globalSetup: './e2e/support/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: { browserName: 'chromium', serviceWorkers: 'allow' },
});
