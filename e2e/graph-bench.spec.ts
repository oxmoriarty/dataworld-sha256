import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Browser benchmark for multi-source BFS (P4.3, R-3.3 AC3, R-6.8): under 500 ms in Chromium on
 * the generated 5,000-node, 15,000-relationship fixture. Page load and fixture generation happen
 * before timing starts. Run alone with `npm run bench:graph:browser`. Results are in
 * docs/graph-performance.md.
 */
test.use({ serviceWorkers: 'block' });

const BROWSER_LIMIT_MS = 500;
let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

interface Result {
  nodes: number;
  relationships: number;
  reached: number;
  matchesReference: boolean;
  warmup: number;
  runs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  userAgent: string;
}

test('multi-source BFS on 5,000 nodes and 15,000 relationships stays under 500 ms in the browser', async ({
  page,
  browser,
}, info) => {
  await page.goto(`${site.origin}/`);
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__DW_E2E_GRAPH__ !== undefined,
  );
  const m = await page.evaluate((): Result => {
    const hook = (window as unknown as Record<string, unknown>).__DW_E2E_GRAPH__ as {
      run: (warmup: number, runs: number) => Result;
    };
    return hook.run(5, 30);
  });
  const line = { ...m, browserVersion: browser.version() };
  info.annotations.push({ type: 'graph-bfs-browser', description: JSON.stringify(line) });
  console.log(`graph-bfs-browser ${JSON.stringify(line)}`);
  expect(m.nodes).toBe(5000);
  expect(m.relationships).toBe(15000);
  expect(m.matchesReference).toBe(true);
  expect(m.reached).toBeGreaterThan(2500);
  expect(m.medianMs).toBeLessThan(BROWSER_LIMIT_MS);
  expect(m.maxMs).toBeLessThan(BROWSER_LIMIT_MS);
});

test('full propagate on 5,000 nodes and 15,000 relationships stays under 500 ms in the browser', async ({
  page,
  browser,
}, info) => {
  await page.goto(`${site.origin}/`);
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__DW_E2E_GRAPH__ !== undefined,
  );
  const m = await page.evaluate((): Result => {
    const hook = (window as unknown as Record<string, unknown>).__DW_E2E_GRAPH__ as {
      runPropagate: (warmup: number, runs: number) => Result;
    };
    return hook.runPropagate(5, 30);
  });
  const line = { ...m, browserVersion: browser.version() };
  info.annotations.push({ type: 'graph-propagate-browser', description: JSON.stringify(line) });
  console.log(`graph-propagate-browser ${JSON.stringify(line)}`);
  expect(m.nodes).toBe(5000);
  expect(m.relationships).toBe(15000);
  expect(m.matchesReference).toBe(true);
  expect(m.reached).toBeGreaterThan(2500);
  expect(m.medianMs).toBeLessThan(BROWSER_LIMIT_MS);
  expect(m.maxMs).toBeLessThan(BROWSER_LIMIT_MS);
});

test('full scenario result on 5,000 nodes and 15,000 relationships stays under 500 ms in the browser', async ({
  page,
  browser,
}, info) => {
  await page.goto(`${site.origin}/`);
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__DW_E2E_GRAPH__ !== undefined,
  );
  const m = await page.evaluate((): Result => {
    const hook = (window as unknown as Record<string, unknown>).__DW_E2E_GRAPH__ as {
      runScenarioResult: (warmup: number, runs: number) => Result;
    };
    return hook.runScenarioResult(5, 30);
  });
  const line = { ...m, browserVersion: browser.version() };
  info.annotations.push({ type: 'graph-scenario-browser', description: JSON.stringify(line) });
  console.log(`graph-scenario-browser ${JSON.stringify(line)}`);
  expect(m.nodes).toBe(5000);
  expect(m.relationships).toBe(15000);
  expect(m.matchesReference).toBe(true);
  expect(m.reached).toBeGreaterThan(2500);
  expect(m.medianMs).toBeLessThan(BROWSER_LIMIT_MS);
  expect(m.maxMs).toBeLessThan(BROWSER_LIMIT_MS);
});
