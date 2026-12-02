import type { Page } from '@playwright/test';

/** Generated Explorer fixtures from `src/testing/e2e/explorerFixtureHook.ts` (e2e build only). */
export type Fixture = 'interactive' | 'rendering' | 'large';

/** Opens the signed-in Explorer, creates the fixture world and returns the start time (ms). */
export async function openFixture(page: Page, origin: string, fixture: Fixture) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${origin}/app/explorer`);
  await page.waitForFunction(
    () => '__DW_E2E_EXPLORER__' in window && !!document.querySelector('h1'),
  );
  const started = Date.now();
  await page.evaluate(
    (name) =>
      (
        window as unknown as {
          __DW_E2E_EXPLORER__: { createWorld: (n: string) => Promise<unknown> };
        }
      ).__DW_E2E_EXPLORER__.createWorld(name),
    fixture,
  );
  return started;
}

/** Shape of `E2eScenarioSummary` in `src/testing/e2e/explorerFixtureHook.ts`. */
export interface AppliedScenario {
  computeMs: number;
  disrupted: string[];
  affected: string[];
  retains: string[];
  affectedRelationships: string[];
}

/**
 * Like `openFixture`, but the hook also computes the benchmark scenario and sets it as the active
 * run before the world is registered, so the Explorer opens with the scenario applied. The start
 * time is taken before the hook is called, so it includes fixture generation, the scenario
 * computation (reported as `scenario.computeMs`) and saving the world.
 */
export async function openFixtureWithScenario(page: Page, origin: string, fixture: Fixture) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${origin}/app/explorer`);
  await page.waitForFunction(
    () => '__DW_E2E_EXPLORER__' in window && !!document.querySelector('h1'),
  );
  const started = Date.now();
  const created = await page.evaluate(
    (name) =>
      (
        window as unknown as {
          __DW_E2E_EXPLORER__: {
            createWorld: (
              n: string,
              apply: boolean,
            ) => Promise<{ id: string; nodes: number; scenario?: AppliedScenario }>;
          };
        }
      ).__DW_E2E_EXPLORER__.createWorld(name, true),
    fixture,
  );
  if (!created.scenario) throw new Error('the hook did not apply a scenario');
  return { started, scenario: created.scenario };
}

export async function canvasBox(page: Page) {
  const canvas = page.getByTestId('explorer-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no box');
  return box;
}

/** Centre point of the drawn node nearest the canvas centre. */
export async function centreNodePoint(page: Page): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId('explorer-canvas');
  const box = await canvasBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const nodes = canvas.locator('.react-flow__node');
  let target: { x: number; y: number } | null = null;
  let best = Number.POSITIVE_INFINITY;
  const count = Math.min(await nodes.count(), 80);
  for (let i = 0; i < count; i++) {
    const b = await nodes.nth(i).boundingBox();
    if (!b) continue;
    const d = Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
    if (d < best) {
      best = d;
      target = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }
  }
  if (!target) throw new Error('no node to drag');
  return target;
}

/** Press on `target` and drag it about 150 px in 40 mouse moves. */
export async function dragFrom(page: Page, target: { x: number; y: number }) {
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(target.x + i * 3, target.y + i * 1.5, { steps: 1 });
  }
  await page.mouse.up();
}
