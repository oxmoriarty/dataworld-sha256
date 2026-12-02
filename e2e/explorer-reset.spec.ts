import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Explorer scenario reset on the e2e build (R-6.6 AC2): a Reset scenario button and Alt+Shift+R,
 * both of which drop the shown scenario and return the graph to baseline.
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

async function openApp(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
    // Net number of keydown listeners on `window` (the target of the reset shortcut), so a view
    // that registers twice, or leaves one behind, changes the count by more than one.
    const w = window as unknown as Record<string, unknown>;
    const live = new Set<string>();
    const ids = new WeakMap<object, number>();
    let next = 0;
    const id = (l: unknown, capture: unknown) => {
      if (typeof l !== 'function') return null;
      if (!ids.has(l)) ids.set(l, next++);
      return `${String(ids.get(l))}:${capture === true || (typeof capture === 'object' && capture !== null && (capture as { capture?: boolean }).capture === true) ? 'c' : 'b'}`;
    };
    // Called with the original `this` below.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const add = EventTarget.prototype.addEventListener;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, l, o) {
      if (this === window && type === 'keydown') {
        const k = id(l, o);
        if (k) live.add(k);
      }
      add.call(this, type, l, o);
    };
    EventTarget.prototype.removeEventListener = function (type, l, o) {
      if (this === window && type === 'keydown') {
        const k = id(l, o);
        if (k) live.delete(k);
      }
      remove.call(this, type, l, o);
    };
    w.__dwKeydownCount = () => live.size;
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
}

const keydownListeners = (page: Page) =>
  page.evaluate(() => (window as unknown as { __dwKeydownCount: () => number }).__dwKeydownCount());

async function runBs02InLab(page: Page) {
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(SUMMARY);
}

async function openExplorerWithScenario(page: Page): Promise<Locator> {
  await openApp(page);
  await runBs02InLab(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expectScenarioShown(page, canvas);
  return canvas;
}

async function expectScenarioShown(page: Page, canvas: Locator) {
  await expect(page.getByTestId('scenario-strip')).toContainText(`Scenario shown: ${SUMMARY}`);
  await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
  await expect(canvas).toHaveAttribute('data-disrupted-keys', 'bs-02');
  await expect(canvas.locator('[data-scenario-state="disrupted"]')).toHaveCount(1);
  await expect(
    canvas.locator('[data-scenario-state="retains"], [data-scenario-state="affected"]'),
  ).toHaveCount(15);
  await expect(canvas.locator('.dw-affected-edge')).toHaveCount(22);
  await expect(page.getByTestId('compare-toggle')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset scenario' })).toBeVisible();
}

async function expectBaseline(page: Page, canvas: Locator) {
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
  for (const attr of [
    'data-disrupted-keys',
    'data-affected-keys',
    'data-retains-keys',
    'data-affected-edges',
  ]) {
    await expect(canvas).toHaveAttribute(attr, '');
  }
  await expect(canvas.locator('[data-scenario-state]')).toHaveCount(0);
  await expect(canvas.locator('.dw-affected-edge')).toHaveCount(0);
  await expect(page.getByTestId('scenario-strip')).toHaveCount(0);
  await expect(page.getByTestId('compare-toggle')).toHaveCount(0);
  await expect(page.getByTestId('limitations')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reset scenario' })).toHaveCount(0);
  await expect(page.getByTestId('announcement')).toHaveText('Scenario reset');
}

test('no Reset scenario button and no effect from Alt+Shift+R when no scenario is shown', async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(page.getByRole('button', { name: 'Reset scenario' })).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByTestId('announcement')).toHaveText('');
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
});

test('the Reset scenario button restores the baseline graph and keeps focus on the page', async ({
  page,
}) => {
  const canvas = await openExplorerWithScenario(page);
  const button = page.getByRole('button', { name: 'Reset scenario' });
  await expect(button).toHaveAttribute('aria-keyshortcuts', 'Alt+Shift+R');
  await button.focus();
  await page.keyboard.press('Enter');
  await expectBaseline(page, canvas);
  await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeFocused();
  // The shown scenario is gone from the Lab too: reset drops the active run.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
});

test('Alt+Shift+R restores the baseline graph while the Explorer is open', async ({ page }) => {
  const canvas = await openExplorerWithScenario(page);
  await page.keyboard.press('Alt+Shift+R');
  await expectBaseline(page, canvas);
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
});

test('reset works from the Original compare view', async ({ page }) => {
  const canvas = await openExplorerWithScenario(page);
  await page.getByRole('radio', { name: 'Original' }).check();
  await expect(canvas).toHaveAttribute('data-compare-view', 'original');
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await expectBaseline(page, canvas);
});

test('Alt+Shift+R typed in the search box does not reset; from the page it does', async ({
  page,
}) => {
  const canvas = await openExplorerWithScenario(page);
  const search = page.getByLabel('Search entities');
  await search.focus();
  await page.keyboard.press('Alt+Shift+R');
  await expectScenarioShown(page, canvas);
  await expect(page.getByTestId('announcement')).toHaveText('');
  await page.getByRole('radio', { name: 'Simulated' }).focus();
  await page.keyboard.press('Alt+Shift+R');
  await expectBaseline(page, canvas);
  // The focused radio left with the scenario; focus moved to the heading, not the page body.
  await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeFocused();
});

test('Alt+Shift+R with the Reset scenario button focused keeps focus on the heading', async ({
  page,
}) => {
  const canvas = await openExplorerWithScenario(page);
  await page.getByRole('button', { name: 'Reset scenario' }).focus();
  await page.keyboard.press('Alt+Shift+R');
  await expectBaseline(page, canvas);
  await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeFocused();
});

test('the shortcut is registered once, by the mounted view only, and removed on leaving it', async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(page.getByTestId('explorer-canvas').locator('.react-flow__node')).toHaveCount(45);
  const explorerWithout = await keydownListeners(page);

  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run scenario' })).toBeVisible();
  const labWithout = await keydownListeners(page);
  await runBs02InLab(page);
  expect(await keydownListeners(page)).toBe(labWithout + 1);

  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expectScenarioShown(page, canvas);
  expect(await keydownListeners(page)).toBe(explorerWithout + 1);

  // Back and forth does not leave a listener behind.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByTestId('scenario-result')).toBeVisible();
  expect(await keydownListeners(page)).toBe(labWithout + 1);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expectScenarioShown(page, canvas);
  expect(await keydownListeners(page)).toBe(explorerWithout + 1);

  await page.keyboard.press('Alt+Shift+R');
  await expectBaseline(page, canvas);
  expect(await keydownListeners(page)).toBe(explorerWithout);
});

test('the Scenario Lab button and shortcut still reset after an Explorer reset', async ({
  page,
}) => {
  const canvas = await openExplorerWithScenario(page);
  await page.keyboard.press('Alt+Shift+R');
  await expectBaseline(page, canvas);

  await runBs02InLab(page);
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();

  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(SUMMARY);
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByTestId('scenario-result')).toHaveCount(0);

  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
  await expect(canvas.locator('[data-scenario-state]')).toHaveCount(0);
});
