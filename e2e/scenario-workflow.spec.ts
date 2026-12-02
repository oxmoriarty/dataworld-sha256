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
  from: string;
  to: string;
}
/** Flow relationships of the sample: `source id,destination id,type,...`. */
const rels: Rel[] = readFileSync(
  new URL('../src/data/sample/relationships.csv', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [from = '', to = ''] = line.split(',');
    return { from, to };
  });
const entityKeys = new Set(
  readFileSync(new URL('../src/data/sample/entities.csv', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split(',')[0] ?? ''),
);
const bs02 = DISRUPTIONS.find((s) => s.disabled === 'bs-02');
const expectedAffected = [...(bs02?.downstream ?? [])].sort();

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
  expect(await keys(canvas, 'data-affected-edges')).toHaveLength(22);
  const retains = await keys(canvas, 'data-retains-keys');
  for (const k of retains) expect(affected).toContain(k);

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
    await expect(state(k)).not.toHaveAttribute(
      'data-scenario-state',
      /^(disrupted|affected|retains)$/,
    );
  }
  await expect(canvas.locator('.dw-affected-edge')).not.toHaveCount(0);

  // Inspector on an unaffected entity and on every affected entity: role, source path, shortest path.
  const first = unaffected[0] ?? '';
  await canvas.locator(`.react-flow__node[data-id="${first}"]`).click();
  await expect(canvas).toHaveAttribute('data-selected-key', first);
  await expect(page.getByTestId('inspector-role')).toHaveText('Not affected');
  await expect(page.getByTestId('inspector-path')).toHaveCount(0);

  for (const target of affected) {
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

  // Alt+Shift+R is registered by the Scenario Lab only: it does nothing in the Explorer.
  await page.keyboard.press('Alt+Shift+R');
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
  await runBs02(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  expect((await keys(canvas, 'data-affected-keys')).sort()).toEqual(expectedAffected);
  expect(await keys(canvas, 'data-affected-edges')).toHaveLength(22);
  await canvas.locator('.react-flow__node[data-id="rd-06"]').click();
  await expect(page.getByTestId('inspector-role')).toHaveText('Affected');
  const path = (
    (await page.getByTestId('inspector-path').getAttribute('data-path-keys')) ?? ''
  ).split(',');
  expect(path.length - 1).toBe(bfsDistance('bs-02', 'rd-06'));
  await page.getByRole('radio', { name: 'Original' }).check();
  await expectBaseline(page, false);
  await page.getByRole('radio', { name: 'Simulated' }).check();
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByTestId('scenario-result')).toHaveCount(0);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expectBaseline(page);
});
