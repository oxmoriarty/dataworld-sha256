import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { canvasBox, centreNodePoint, dragFrom, openFixture } from './support/explorerFixture';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Explorer scale benchmark (P5.8, R-4.10). Runs the real Explorer on generated fixtures of 500
 * and 2,000 nodes. The fast 5,000-node safeguard checks live in `explorer-scale-safeguard.spec.ts`
 * and run with the default `npm run test:e2e`. Frame rate is counted with requestAnimationFrame while
 * Playwright pans and zooms with the mouse. Selection latency runs inside the page from a
 * dispatched click to the next painted frame. Results are printed and written to
 * `test-results/explorer-scale.json`; see docs/explorer-performance.md for recorded numbers.
 * Run alone with `npm run bench:explorer`.
 */
test.use({ serviceWorkers: 'block' });
// Long upper bounds: at 2,000 nodes the dagre layout alone takes minutes (docs/explorer-performance.md).
test.describe.configure({ timeout: 900_000 });

const MIN_FPS_AT_500 = 30;
let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

interface FrameStats {
  frames: number;
  durationMs: number;
  fps: number;
  p95GapMs: number;
  maxGapMs: number;
}

async function startFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__frames = [];
    w.__run = true;
    const tick = (t: number) => {
      if (!w.__run) return;
      w.__frames.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrames(page: Page): Promise<FrameStats> {
  const times = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__run = false;
    return w.__frames;
  });
  const gaps = times.slice(1).map((t, i) => t - (times[i] ?? t));
  const sorted = [...gaps].sort((a, b) => a - b);
  const durationMs = (times[times.length - 1] ?? 0) - (times[0] ?? 0);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    frames: gaps.length,
    durationMs: round(durationMs),
    fps: durationMs > 0 ? round((gaps.length / durationMs) * 1000) : 0,
    p95GapMs: round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
    maxGapMs: round(sorted[sorted.length - 1] ?? 0),
  };
}

const viewport = (page: Page) =>
  page.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform);

/** Drag the empty pane 300 px to the right in 60 mouse moves. */
async function pan(page: Page): Promise<FrameStats> {
  const box = await canvasBox(page);
  // Start near the top left of the canvas, away from the controls and the minimap at the bottom.
  const x = box.x + 40;
  const y = box.y + 40;
  await page.mouse.move(x, y);
  await startFrames(page);
  await page.mouse.down();
  for (let i = 1; i <= 60; i++) await page.mouse.move(x + i * 5, y + i, { steps: 1 });
  await page.mouse.up();
  return stopFrames(page);
}

/** Wheel zoom in then out around the canvas centre. */
async function zoom(page: Page): Promise<FrameStats> {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await startFrames(page);
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -120);
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, 120);
  return stopFrames(page);
}

interface SelectionStats {
  samplesMs: number[];
  medianMs: number;
  maxMs: number;
}

/** Click to `data-selected-key` change, then to the next painted frame, inside the page. */
async function selection(page: Page, runs: number): Promise<SelectionStats> {
  const samplesMs = await page.evaluate(async (n) => {
    const canvas = document.querySelector<HTMLElement>('[data-testid="explorer-canvas"]');
    if (!canvas) throw new Error('no canvas');
    const nodes = [...canvas.querySelectorAll<HTMLElement>('.react-flow__node')];
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const el = nodes[(i * 7) % nodes.length];
      const id = el?.dataset.id;
      if (!el || !id) throw new Error('no node');
      const t0 = performance.now();
      const changed = new Promise<void>((resolve) => {
        const check = () => {
          if (canvas.dataset.selectedKey === id) {
            obs.disconnect();
            resolve();
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(canvas, { attributes: true, attributeFilter: ['data-selected-key'] });
      });
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await changed;
      await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      out.push(performance.now() - t0);
      await new Promise((r) => setTimeout(r, 100));
    }
    return out;
  }, runs);
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    samplesMs: samplesMs.map(round),
    medianMs: round(sorted[Math.floor(sorted.length / 2)] ?? 0),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
  };
}

/** Prints a result and writes it to `test-results/explorer-scale-<key>.json`. */
function record(key: string, value: unknown) {
  console.log(`explorer-scale ${key}: ${JSON.stringify(value)}`);
  const dir = path.resolve(import.meta.dirname, '../test-results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `explorer-scale-${key}.json`), JSON.stringify(value, null, 2));
}

/** Drag one node about 150 px while counting frames. */
async function dragNode(page: Page): Promise<FrameStats> {
  const target = await centreNodePoint(page);
  await page.mouse.move(target.x, target.y);
  await startFrames(page);
  await dragFrom(page, target);
  return stopFrames(page);
}

async function environment(page: Page) {
  return page.evaluate(() => ({
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
  }));
}

for (const [fixture, nodes] of [
  ['interactive', 500],
  ['rendering', 2000],
] as const) {
  test(`${String(nodes)} nodes: draws, then pan, zoom, selection and drag timings`, async ({
    page,
  }) => {
    const started = await openFixture(page, site.origin, fixture);
    const canvas = page.getByTestId('explorer-canvas');
    await expect(canvas).toBeVisible({ timeout: 600_000 });
    await expect(page.getByTestId('canvas-counts')).toContainText(`Showing ${String(nodes)}`);
    await expect(canvas.locator('.react-flow__node').first()).toBeVisible();
    const drawMs = Date.now() - started;
    await expect(page.getByTestId('explorer-too-large')).toHaveCount(0);

    // The scripted gestures must really move the viewport, or the frame counts mean nothing.
    const t0 = await viewport(page);
    await pan(page);
    const t1 = await viewport(page);
    expect(t1).not.toBe(t0);
    await zoom(page);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(200);
    expect(await viewport(page)).not.toBe(t1);

    const panRuns: FrameStats[] = [];
    const zoomRuns: FrameStats[] = [];
    for (let i = 0; i < 3; i++) panRuns.push(await pan(page));
    for (let i = 0; i < 3; i++) zoomRuns.push(await zoom(page));
    // Back to fit view so selection and drag start from the same framing.
    await page.getByRole('button', { name: 'fit view' }).click();
    await page.waitForTimeout(500);
    const select = await selection(page, 9);
    const drag = await dragNode(page);
    record(String(nodes), {
      environment: await environment(page),
      openToFirstNodeMs: drawMs,
      pan: panRuns,
      zoom: zoomRuns,
      selection: select,
      drag,
    });

    if (nodes === 500) {
      for (const run of [...panRuns, ...zoomRuns])
        expect(run.fps).toBeGreaterThanOrEqual(MIN_FPS_AT_500);
    }
    expect(select.samplesMs.length).toBe(9);
  });
}
