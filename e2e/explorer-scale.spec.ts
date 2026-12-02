import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  canvasBox,
  centreNodePoint,
  dragFrom,
  openFixture,
  openFixtureWithScenario,
} from './support/explorerFixture';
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
/**
 * Wheel steps each way per zoom run. With a scenario applied at 2,000 nodes one wheel step takes
 * about 2.4 s, so 25 each way (four runs) exceeds any sane timeout. That case uses 5 each way and
 * records the count in its output; every other case keeps 25.
 */
const SCENARIO_ZOOM_STEPS_AT_2000 = 5;
const SCENARIO_TIMEOUT_MS = 1_500_000;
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
async function zoom(page: Page, stepsEachWay = 25): Promise<FrameStats> {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await startFrames(page);
  for (let i = 0; i < stepsEachWay; i++) await page.mouse.wheel(0, -120);
  for (let i = 0; i < stepsEachWay; i++) await page.mouse.wheel(0, 120);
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

interface ScenarioSelectionStats extends SelectionStats {
  /** Inspector role seen for each sample, in order. */
  roles: string[];
}

/**
 * Click an entity in each scenario state in turn (disrupted, affected, retains, not affected), then
 * wait for the selection key, for the inspector scenario section with the expected role, and for
 * the next painted frame. Entities are taken from the drawn nodes by their `dw-*` state class.
 */
async function scenarioSelection(page: Page, runs: number): Promise<ScenarioSelectionStats> {
  const out = await page.evaluate(async (n) => {
    const canvas = document.querySelector<HTMLElement>('[data-testid="explorer-canvas"]');
    if (!canvas) throw new Error('no canvas');
    const wanted = [
      ['dw-disrupted', 'disrupted'],
      ['dw-affected', 'affected'],
      ['dw-retains', 'affected'],
      ['dw-baseline', 'unaffected'],
    ] as const;
    const pools = wanted.map(([cls]) => [
      ...canvas.querySelectorAll<HTMLElement>(`.react-flow__node.${cls}`),
    ]);
    const samples: number[] = [];
    const roles: string[] = [];
    for (let i = 0; i < n; i++) {
      const k = i % wanted.length;
      const pool = pools[k] ?? [];
      const el = pool[Math.floor(i / wanted.length) % Math.max(pool.length, 1)];
      const id = el?.dataset.id;
      const role = wanted[k]?.[1];
      if (!el || !id || !role) continue; // no drawn node in that state
      const t0 = performance.now();
      const ready = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          obs.disconnect();
          reject(new Error(`inspector did not show ${role} for ${id}`));
        }, 15_000);
        const check = () => {
          const section = document.querySelector('[data-testid="inspector-scenario"]');
          if (canvas.dataset.selectedKey === id && section?.getAttribute('data-role') === role) {
            obs.disconnect();
            clearTimeout(timer);
            resolve();
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(document.body, { attributes: true, childList: true, subtree: true });
      });
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await ready;
      await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      samples.push(performance.now() - t0);
      roles.push(role);
      await new Promise((r) => setTimeout(r, 100));
    }
    return { samples, roles };
  }, runs);
  const sorted = [...out.samples].sort((a, b) => a - b);
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    samplesMs: out.samples.map(round),
    medianMs: round(sorted[Math.floor(sorted.length / 2)] ?? 0),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
    roles: out.roles,
  };
}

/**
 * Switch the compare view radio between Original and Simulated. Each sample runs from the click to
 * `data-scenario-active` flipping on the canvas, then to the next painted frame. This covers React's
 * re-render and the browser's next frame, not a full paint of every layer, so it is a close lower
 * bound on what a user sees.
 */
async function toggleViews(page: Page, pairs: number) {
  const out = await page.evaluate(async (n) => {
    const canvas = document.querySelector<HTMLElement>('[data-testid="explorer-canvas"]');
    if (!canvas) throw new Error('no canvas');
    const radio = (v: string) =>
      document.querySelector<HTMLInputElement>(`input[name="compare-view"][value="${v}"]`);
    const flip = async (to: 'original' | 'simulated') => {
      const el = radio(to);
      if (!el) throw new Error(`no ${to} radio`);
      const active = to === 'simulated' ? 'true' : 'false';
      const t0 = performance.now();
      const done = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          obs.disconnect();
          reject(new Error(`view did not switch to ${to}`));
        }, 30_000);
        const check = () => {
          if (canvas.dataset.scenarioActive === active && canvas.dataset.compareView === to) {
            obs.disconnect();
            clearTimeout(timer);
            resolve();
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(canvas, { attributes: true });
      });
      el.click();
      await done;
      await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const ms = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 200));
      const styled = canvas.querySelectorAll(
        '.react-flow__node.dw-disrupted, .react-flow__node.dw-affected, .react-flow__node.dw-retains',
      ).length;
      return { ms, styled };
    };
    const toOriginal: number[] = [];
    const toSimulated: number[] = [];
    let styledInOriginal = 0;
    let styledInSimulated = 0;
    for (let i = 0; i < n; i++) {
      const a = await flip('original');
      toOriginal.push(a.ms);
      styledInOriginal = Math.max(styledInOriginal, a.styled);
      const b = await flip('simulated');
      toSimulated.push(b.ms);
      styledInSimulated = b.styled;
    }
    return { toOriginal, toSimulated, styledInOriginal, styledInSimulated };
  }, pairs);
  const round = (v: number) => Math.round(v * 10) / 10;
  const median = (xs: number[]) =>
    round([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0);
  return {
    toOriginalMs: out.toOriginal.map(round),
    toSimulatedMs: out.toSimulated.map(round),
    toOriginalMedianMs: median(out.toOriginal),
    toSimulatedMedianMs: median(out.toSimulated),
    maxMs: round(Math.max(...out.toOriginal, ...out.toSimulated)),
    styledNodesDrawnInOriginal: out.styledInOriginal,
    styledNodesDrawnInSimulated: out.styledInSimulated,
  };
}

const sameSet = (a: string[], b: string[]) => {
  const set = new Set(b);
  return a.length === set.size && new Set(a).size === a.length && a.every((k) => set.has(k));
};
const keysOf = (attr: string | undefined) => (attr ? attr.split(',') : []);

for (const [fixture, nodes] of [
  ['interactive', 500],
  ['rendering', 2000],
] as const) {
  test(`${String(nodes)} nodes with a scenario applied: styling, pan, zoom, inspector selection and view toggle`, async ({
    page,
  }) => {
    test.setTimeout(SCENARIO_TIMEOUT_MS);
    const zoomSteps = nodes === 2000 ? SCENARIO_ZOOM_STEPS_AT_2000 : 25;
    const { started, scenario } = await openFixtureWithScenario(page, site.origin, fixture);
    const canvas = page.getByTestId('explorer-canvas');
    await expect(canvas).toBeVisible({ timeout: 600_000 });
    await expect(page.getByTestId('canvas-counts')).toContainText(`Showing ${String(nodes)}`);
    const styled = canvas.locator(
      '.react-flow__node.dw-disrupted, .react-flow__node.dw-affected, .react-flow__node.dw-retains',
    );
    await expect(styled.first()).toBeVisible({ timeout: 600_000 });
    const firstStyledNodeMs = Date.now() - started;
    await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
    await expect(page.getByTestId('explorer-too-large')).toHaveCount(0);
    await page.waitForTimeout(500);

    // The styled sets on the canvas must equal the sets in the computed result.
    const data = await canvas.evaluate((el) => ({
      disrupted: el.getAttribute('data-disrupted-keys') ?? '',
      affected: el.getAttribute('data-affected-keys') ?? '',
      retains: el.getAttribute('data-retains-keys') ?? '',
      edges: el.getAttribute('data-affected-edges') ?? '',
    }));
    const styledEqualsResult = {
      disrupted: sameSet(keysOf(data.disrupted), scenario.disrupted),
      affected: sameSet(keysOf(data.affected), scenario.affected),
      retains: sameSet(keysOf(data.retains), scenario.retains),
      affectedRelationships: sameSet(keysOf(data.edges), scenario.affectedRelationships),
    };
    // Drawn elements: React Flow only draws what is in view (onlyRenderVisibleElements).
    const drawn = {
      nodes: await canvas.locator('.react-flow__node').count(),
      disrupted: await canvas.locator('.react-flow__node.dw-disrupted').count(),
      affected: await canvas.locator('.react-flow__node.dw-affected').count(),
      retains: await canvas.locator('.react-flow__node.dw-retains').count(),
      baseline: await canvas.locator('.react-flow__node.dw-baseline').count(),
      affectedEdges: await canvas.locator('.react-flow__edge.dw-affected-edge').count(),
      edges: await canvas.locator('.react-flow__edge').count(),
    };

    const t0 = await viewport(page);
    await pan(page);
    const t1 = await viewport(page);
    expect(t1).not.toBe(t0);
    await zoom(page, zoomSteps);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(200);
    expect(await viewport(page)).not.toBe(t1);

    const panRuns: FrameStats[] = [];
    const zoomRuns: FrameStats[] = [];
    for (let i = 0; i < 3; i++) panRuns.push(await pan(page));
    for (let i = 0; i < 3; i++) zoomRuns.push(await zoom(page, zoomSteps));
    await page.getByRole('button', { name: 'fit view' }).click();
    await page.waitForTimeout(500);
    const select = await scenarioSelection(page, 12);
    const toggle = await toggleViews(page, 5);
    record(`scenario-${String(nodes)}`, {
      environment: await environment(page),
      scenario: {
        computeMs: Math.round(scenario.computeMs * 10) / 10,
        disrupted: scenario.disrupted.length,
        affected: scenario.affected.length,
        retains: scenario.retains.length,
        affectedRelationships: scenario.affectedRelationships.length,
      },
      openToFirstStyledNodeMs: firstStyledNodeMs,
      styledEqualsResult,
      drawn,
      pan: panRuns,
      zoomWheelStepsEachWay: zoomSteps,
      zoom: zoomRuns,
      selectionWithInspector: select,
      toggle,
    });

    expect(styledEqualsResult).toEqual({
      disrupted: true,
      affected: true,
      retains: true,
      affectedRelationships: true,
    });
    expect(select.samplesMs.length).toBeGreaterThanOrEqual(6);
    expect(toggle.styledNodesDrawnInOriginal).toBe(0);
    expect(toggle.styledNodesDrawnInSimulated).toBeGreaterThan(0);
    if (nodes === 500) {
      for (const run of [...panRuns, ...zoomRuns])
        expect(run.fps).toBeGreaterThanOrEqual(MIN_FPS_AT_500);
    }
  });
}

const COLD_LOADS = 5;
const SUBSEQUENT_PANS = 3;

/**
 * Cold first pan at 500 nodes with a scenario applied (R-4.10 AC2). Each of the five samples is a
 * fresh browser context and page load. After the graph is styled the page is left alone (network
 * idle, three animation frames, 1 s idle) and then the very first viewport gesture is the recorded
 * pan: no warm-up pan, no zoom, no fit view, no wheel. The only input before it is the mouse move to
 * the pan start point, which is the first step of the pan itself. Subsequent pans in the same page
 * are recorded separately so cold and warm numbers are not mixed.
 */
test('500 nodes with a scenario applied: cold first pan in fresh page loads, then subsequent pans', async ({
  browser,
}) => {
  test.setTimeout(SCENARIO_TIMEOUT_MS);
  const cold: FrameStats[] = [];
  const subsequent: FrameStats[][] = [];
  const open: number[] = [];
  let env: Awaited<ReturnType<typeof environment>> | null = null;
  for (let load = 0; load < COLD_LOADS; load++) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      const { started } = await openFixtureWithScenario(page, site.origin, 'interactive');
      const canvas = page.getByTestId('explorer-canvas');
      await expect(canvas).toBeVisible({ timeout: 600_000 });
      await expect(page.getByTestId('canvas-counts')).toContainText('Showing 500');
      await expect(
        canvas
          .locator(
            '.react-flow__node.dw-disrupted, .react-flow__node.dw-affected, .react-flow__node.dw-retains',
          )
          .first(),
      ).toBeVisible({ timeout: 600_000 });
      await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
      open.push(Date.now() - started);
      await page.waitForLoadState('networkidle');
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            let n = 0;
            const tick = () => {
              if (++n >= 3) resolve();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
      await page.waitForTimeout(1_000);
      env ??= await environment(page);

      const before = await viewport(page);
      cold.push(await pan(page));
      expect(await viewport(page)).not.toBe(before);
      const later: FrameStats[] = [];
      for (let i = 0; i < SUBSEQUENT_PANS; i++) later.push(await pan(page));
      subsequent.push(later);
    } finally {
      await context.close();
    }
  }
  record('scenario-500-cold-pan', {
    environment: env,
    loads: COLD_LOADS,
    openToFirstStyledNodeMs: open,
    coldFirstPan: cold,
    subsequentPans: subsequent,
  });
  for (const run of cold) expect(run.fps).toBeGreaterThanOrEqual(MIN_FPS_AT_500);
});
