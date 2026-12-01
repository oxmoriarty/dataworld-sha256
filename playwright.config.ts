import { defineConfig } from '@playwright/test';

/**
 * Offline shell tests (P1.6). They run against the production build: global setup runs
 * `npm run build`, and each test serves a private copy of `dist/` from a local static server.
 * The specs live in `e2e/` so Vitest never picks them up.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/support/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: { browserName: 'chromium', serviceWorkers: 'allow' },
});
