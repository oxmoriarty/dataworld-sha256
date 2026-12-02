import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Responsiveness of the CSV import (P3.3, R-2.2 AC4). A generated 50,000-row file is parsed by
 * the real module worker in Chromium while the main thread is probed for long tasks and timer
 * gaps. The thresholds are generous so a slow CI runner does not make the test flaky; the
 * measured numbers are attached to the test report and recorded in docs/csv-import.md.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

interface Measure {
  workersCreated: number;
  rows: number;
  ok: boolean;
  fileBytes: number;
  parseMs: number;
  maxGapMs: number;
  longTasks: number;
  longestTaskMs: number;
  frames: number;
}

test('a 50,000-row CSV parses in the worker without blocking the main thread', async ({
  page,
}, info) => {
  const workerUrls: string[] = [];
  page.on('worker', (w) => workerUrls.push(w.url()));
  await page.goto(`${site.origin}/`);
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__DW_E2E_CSV__ !== undefined,
  );

  const m = await page.evaluate(async (): Promise<Measure> => {
    const hook = (window as unknown as Record<string, unknown>).__DW_E2E_CSV__ as {
      parseCsvFile: (
        f: Blob,
        o: { header: boolean },
      ) => Promise<{ ok: boolean; table?: { rows: unknown[] } }>;
      workersCreated: () => number;
    };
    const lines = ['id,type,name,description'];
    for (let i = 0; i < 50_000; i++) {
      lines.push(`e${String(i)},Supplier,"Name, number ${String(i)}","A ""quoted"" description"`);
    }
    const file = new File([lines.join('\n')], 'big.csv', { type: 'text/csv' });
    await new Promise((r) => setTimeout(r, 50));

    let longTasks = 0;
    let longestTaskMs = 0;
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        longTasks++;
        longestTaskMs = Math.max(longestTaskMs, e.duration);
      }
    });
    observer.observe({ entryTypes: ['longtask'] });

    let maxGapMs = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      maxGapMs = Math.max(maxGapMs, now - last - 10);
      last = now;
    }, 10);
    let frames = 0;
    let raf = requestAnimationFrame(function tick() {
      frames++;
      raf = requestAnimationFrame(tick);
    });

    const start = performance.now();
    const result = await hook.parseCsvFile(file, { header: true });
    const parseMs = performance.now() - start;
    await new Promise((r) => setTimeout(r, 50));
    clearInterval(timer);
    cancelAnimationFrame(raf);
    observer.disconnect();
    return {
      workersCreated: hook.workersCreated(),
      rows: result.table?.rows.length ?? -1,
      ok: result.ok,
      fileBytes: file.size,
      parseMs: Math.round(parseMs),
      maxGapMs: Math.round(maxGapMs),
      longTasks,
      longestTaskMs: Math.round(longestTaskMs),
      frames,
    };
  });

  info.annotations.push({ type: 'csv-50k-measure', description: JSON.stringify(m) });
  console.log(`csv-50k-measure ${JSON.stringify(m)}`);
  // Proof that the parse left the page: the adapter constructed a real Worker, and Chromium
  // reports a dedicated worker running the bundled csv.worker script. If parseInWorker parsed on
  // the main thread (a revert to calling parseCsvText), no Worker is created and both fail.
  expect(m.workersCreated).toBe(1);
  expect(workerUrls.filter((u) => u.includes('csv.worker'))).toHaveLength(1);
  expect(m.ok).toBe(true);
  expect(m.rows).toBe(50_000);
  // Generous on purpose, so a slow runner cannot make this flaky. These bounds only catch a
  // gross stall (a hang or a multi-second block); they do not tell worker from main thread
  // apart (a 50,000-row parse takes about 100 ms). The Worker assertions above do that.
  expect(m.maxGapMs).toBeLessThan(1000);
  expect(m.longestTaskMs).toBeLessThan(1000);
});
