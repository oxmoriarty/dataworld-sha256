import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { DISRUPTIONS } from '../src/data/sample/disruptions';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Review workflow on the e2e build (P7.8): load the sample, run bs-02 in the Scenario Lab, check the
 * Explorer styling, the inspector path, Original/Simulated, and both reset routes. Canvas selection
 * is verified here only; unit tests cannot cover it because of the React update loop in jsdom.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const SUMMARY = '1 disrupted, 15 affected, 22 relationships affected.';

interface Rel {
  key: string;
  from: string;
  to: string;
  type: string;
}
/**
 * The flow types the sample is imported with (see `loadSample.ts`). The path oracle follows only
 * these types, as the app does; every type in the sample is one of them today, and the check below
 * fails if a new type is added to the CSV without being listed here.
 */
const SAMPLE_FLOW_TYPES = new Set([
  'supplies',
  'manufactures',
  'assembles',
  'stores',
  'distributes',
  'delivers',
]);
/** Relationships of the sample: `source id,destination id,type,relationship id,...`. */
const allRels: Rel[] = readFileSync(
  new URL('../src/data/sample/relationships.csv', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [from = '', to = '', type = '', key = ''] = line.split(',');
    return { key, from, to, type };
  });
/** Only flow relationships carry a path. */
for (const r of allRels) {
  if (!SAMPLE_FLOW_TYPES.has(r.type)) throw new Error(`Unlisted flow type in sample: ${r.type}`);
}
const rels = allRels.filter((r) => SAMPLE_FLOW_TYPES.has(r.type));
const entityKeys = new Set(
  readFileSync(new URL('../src/data/sample/entities.csv', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split(',')[0] ?? ''),
);
const bs02 = DISRUPTIONS.find((s) => s.disabled === 'bs-02');
const expectedAffected = [...(bs02?.downstream ?? [])].sort();

/**
 * Independent oracle for the retained path, written from the definition in
 * `src/core/simulation/sourceReach.ts` and not from app output: sources are entities with no
 * incoming flow relationship, one search runs from the sources that are not disrupted and never
 * enters or leaves a disrupted entity, and an affected entity retains a path if it is reached.
 */
function reachableAvoiding(disrupted: string): Set<string> {
  const hasIncoming = new Set(rels.map((r) => r.to));
  const sources = [...entityKeys].filter((k) => k !== disrupted && !hasIncoming.has(k));
  const seen = new Set(sources);
  const queue = [...sources];
  while (queue.length > 0) {
    const cur = queue.shift() ?? '';
    for (const r of rels) {
      if (r.from !== cur || r.to === disrupted || seen.has(r.to)) continue;
      seen.add(r.to);
      queue.push(r.to);
    }
  }
  return seen;
}
const reached = reachableAvoiding('bs-02');
const expectedRetains = expectedAffected.filter((k) => reached.has(k));
const expectedStarved = expectedAffected.filter((k) => !reached.has(k));
/** Relationships downstream of bs-02: both ends are bs-02 or one of its affected entities. */
const downstreamSet = new Set(['bs-02', ...expectedAffected]);
const expectedEdgeKeys = allRels
  .filter((r) => downstreamSet.has(r.from) && downstreamSet.has(r.to))
  .map((r) => r.key)
  .sort();

/** Breadth-first distance from `start` following relationships forward. */
function bfsDistance(start: string, goal: string): number {
  const dist = new Map([[start, 0]]);
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.shift() ?? '';
    for (const r of rels) {
      if (r.from === cur && !dist.has(r.to)) {
        dist.set(r.to, (dist.get(cur) ?? 0) + 1);
        queue.push(r.to);
      }
    }
  }
  return dist.get(goal) ?? -1;
}

async function openLab(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scenario Lab' })).toBeVisible();
}

async function runBs02(page: Page) {
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(SUMMARY);
}

const keys = async (canvas: ReturnType<Page['getByTestId']>, attr: string) =>
  ((await canvas.getAttribute(attr)) ?? '').split(',').filter((k) => k !== '');

const affectedEdgeKeys = async (canvas: ReturnType<Page['getByTestId']>) =>
  (await keys(canvas, 'data-affected-edges')).sort();

async function expectBaseline(page: Page, scenarioGone = true) {
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
  await expect(canvas).toHaveAttribute('data-disrupted-keys', '');
  await expect(canvas).toHaveAttribute('data-affected-keys', '');
  await expect(canvas).toHaveAttribute('data-retains-keys', '');
  await expect(canvas).toHaveAttribute('data-affected-edges', '');
  await expect(
    canvas.locator(
      '[data-scenario-state="disrupted"], [data-scenario-state="affected"], [data-scenario-state="retains"]',
    ),
  ).toHaveCount(0);
  await expect(canvas.locator('.dw-affected-edge')).toHaveCount(0);
  if (scenarioGone) await expect(page.getByTestId('scenario-strip')).toHaveCount(0);
}

/** Inspector on one affected entity: role, retained-path sentence, shortest path from bs-02. */
async function inspectAffected(page: Page, target: string, retains: readonly string[]) {
  const canvas = page.getByTestId('explorer-canvas');
  await canvas.locator(`.react-flow__node[data-id="${target}"]`).click();
  await expect(canvas).toHaveAttribute('data-selected-key', target);
  await expect(page.getByTestId('inspector-role')).toHaveText('Affected');
  await expect(page.getByTestId('inspector-retains')).toHaveText(
    retains.includes(target)
      ? 'Still has a path from a source entity.'
      : 'No path from a source entity that avoids the disrupted entities.',
  );
  const path = (
    (await page.getByTestId('inspector-path').getAttribute('data-path-keys')) ?? ''
  ).split(',');
  expect(path[0]).toBe('bs-02');
  expect(path.at(-1)).toBe(target);
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i] ?? '';
    const b = path[i + 1] ?? '';
    expect(
      rels.some((r) => r.from === a && r.to === b),
      `${a} -> ${b}`,
    ).toBe(true);
  }
  const hops = path.length - 1;
  expect(hops).toBe(bfsDistance('bs-02', target));
  await expect(page.getByRole('heading', { name: /^Shortest dependency path/ })).toHaveText(
    `Shortest dependency path (${String(hops)} ${hops === 1 ? 'hop' : 'hops'})`,
  );
  await expect(page.getByTestId('inspector-path').locator('li')).toHaveCount(path.length);
}

async function workflow(page: Page) {
  await openLab(page);
  await runBs02(page);

  // Explorer styling equals the designed downstream set.
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(page.getByTestId('scenario-strip')).toContainText(`Scenario shown: ${SUMMARY}`);
  await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
  expect(await keys(canvas, 'data-disrupted-keys')).toEqual(['bs-02']);
  const affected = (await keys(canvas, 'data-affected-keys')).sort();
  expect(affected).toEqual(expectedAffected);
  expect(affected).toHaveLength(15);
  expect(await affectedEdgeKeys(canvas)).toEqual(expectedEdgeKeys);
  expect(expectedEdgeKeys).toHaveLength(22);
  await expect(canvas.locator('.dw-affected-edge')).toHaveCount(22);
  // Retained-path set against the oracle. In this scenario every affected entity still has a path
  // from another source (the sample's `starved` af-02 lacks a battery-type supplier, which is a
  // different notion from a source path), so the starved set is empty. The inspector sentence for
  // the starved case is covered by unit tests.
  expect(expectedRetains.length).toBeGreaterThan(0);
  expect(expectedStarved).toEqual([]);
  const retains = (await keys(canvas, 'data-retains-keys')).sort();
  expect(retains).toEqual([...expectedRetains].sort());

  const state = (k: string) =>
    canvas.locator(`.react-flow__node[data-id="${k}"] [data-scenario-state]`);
  await expect(state('bs-02')).toHaveAttribute('data-scenario-state', 'disrupted');
  for (const k of affected) {
    await expect(state(k)).toHaveAttribute(
      'data-scenario-state',
      retains.includes(k) ? 'retains' : 'affected',
    );
  }
  const unaffected = [...entityKeys].filter((k) => k !== 'bs-02' && !affected.includes(k));
  expect(unaffected).toHaveLength(45 - 16);
  for (const k of unaffected) {
    // The app renders an explicit baseline state on every unaffected node while a scenario shows.
    await expect(state(k)).toHaveAttribute('data-scenario-state', 'baseline');
  }

  // Inspector on an unaffected entity and on every affected entity: role, source path, shortest path.
  const first = unaffected[0] ?? '';
  await canvas.locator(`.react-flow__node[data-id="${first}"]`).click();
  await expect(canvas).toHaveAttribute('data-selected-key', first);
  await expect(page.getByTestId('inspector-role')).toHaveText('Not affected');
  await expect(page.getByTestId('inspector-path')).toHaveCount(0);

  for (const target of affected) await inspectAffected(page, target, retains);

  await canvas.locator('.react-flow__node[data-id="bs-02"]').click();
  await expect(page.getByTestId('inspector-role')).toHaveText('Disrupted');
  await expect(page.getByTestId('inspector-path')).toHaveCount(0);

  // Original and Simulated.
  await page.getByRole('radio', { name: 'Original' }).check();
  await expect(canvas).toHaveAttribute('data-compare-view', 'original');
  await expectBaseline(page, false);
  await page.getByRole('radio', { name: 'Simulated' }).check();
  await expect(canvas).toHaveAttribute('data-compare-view', 'simulated');
  expect(await keys(canvas, 'data-disrupted-keys')).toEqual(['bs-02']);
  expect((await keys(canvas, 'data-affected-keys')).sort()).toEqual(expectedAffected);

  // Alt+Shift+R resets from the Explorer too (R-6.6 AC2): the graph is back to baseline and the
  // Original/Simulated toggle goes with the scenario. The Explorer reset specs cover the button.
  await page.keyboard.press('Alt+Shift+R');
  await expectBaseline(page);
  await expect(page.getByTestId('compare-toggle')).toHaveCount(0);
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
  await runBs02(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
  expect(await keys(canvas, 'data-disrupted-keys')).toEqual(['bs-02']);

  // Reset with the Lab control.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expectBaseline(page);
  await expect(page.getByTestId('compare-toggle')).toHaveCount(0);

  // Run again, reset with Alt+Shift+R in the Lab, and the Explorer is back to baseline.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await runBs02(page);
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByTestId('scenario-result')).toHaveCount(0);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expectBaseline(page);
  await expect(page.getByTestId('compare-toggle')).toHaveCount(0);
}

test('load sample, run bs-02, inspect, compare, and reset by button and Alt+Shift+R', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await workflow(page);
});

test('the same workflow gives the same results while offline', async ({
  page,
  context,
}: {
  page: Page;
  context: BrowserContext;
}) => {
  test.setTimeout(120_000);
  await openLab(page);
  // Visit the Explorer once so its lazy route chunk is loaded before the network goes away.
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(page.getByTestId('explorer-canvas').locator('.react-flow__node')).toHaveCount(45);
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run scenario' })).toBeVisible();
  await context.setOffline(true);
  // Scope: with service workers blocked this shows that run, styling and inspector need no network
  // after load. It does not test the offline app shell (offline-shell.spec.ts does). Any request
  // the page tries while offline is recorded and must be none.
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  await runBs02(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  expect((await keys(canvas, 'data-affected-keys')).sort()).toEqual(expectedAffected);
  expect(await affectedEdgeKeys(canvas)).toEqual(expectedEdgeKeys);
  expect((await keys(canvas, 'data-retains-keys')).sort()).toEqual([...expectedRetains].sort());
  // All 15 affected inspector paths, as online: they are cheap and run on the page alone.
  for (const target of expectedAffected) await inspectAffected(page, target, expectedRetains);
  await page.getByRole('radio', { name: 'Original' }).check();
  await expectBaseline(page, false);
  await page.getByRole('radio', { name: 'Simulated' }).check();
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  // The Lab reads the world from the user's database first. The shortcut exists once it shows the run.
  await expect(page.getByTestId('scenario-result')).toBeVisible();
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByTestId('scenario-result')).toHaveCount(0);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expectBaseline(page);
  expect(failed).toEqual([]);
});
