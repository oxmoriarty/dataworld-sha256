// @vitest-environment jsdom
/**
 * Stage 6 acceptance (design 5.12, R-17.7 AC6): several tabs of one browser against one fake
 * project and one fake IndexedDB. Locks and channels are the in-memory fakes of `fakeTabs.ts`, so
 * a tab can be killed the way a crashed page is.
 */
import { describe, expect, it, vi } from 'vitest';
import { OTHER_USER, TEST_USER } from '../testing/fakeCloud';
import { createTabbedApp, type TabbedApp, type TabbedTab } from '../testing/tabbedApp';
import { W1, value } from '../testing/cloudWorldFixtures';
import { makeScenario, makeWorld } from '../testing/repository-contract';
import { leaderLockName } from '../services/sync/leader';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const W2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const settle = (check: () => boolean | Promise<boolean>) =>
  vi.waitFor(async () => {
    expect(await check()).toBe(true);
  });

async function outboxOf(t: TabbedTab) {
  const local = await t.owner.syncFor(t.userId, false);
  return local ? await local.outbox.list() : [];
}

const inserts = (app: TabbedApp, table: string): number =>
  app.backend.calls.filter((c) => c.table === table && c.operation === 'insert').length;

/** Two tabs, `a` first. Both are offline until the test says otherwise, so nothing is sent. */
async function twoTabs(app: TabbedApp): Promise<[TabbedTab, TabbedTab]> {
  const a = app.open('a', { online: false });
  await app.browser.flush();
  const b = app.open('b', { online: false });
  await app.browser.flush();
  expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(a.tab.id);
  return [a, b];
}

function destroyAll(...tabs: TabbedTab[]): void {
  for (const t of tabs) t.stores.destroy();
}

describe('two tabs on one database', () => {
  it('run exactly one sync, however both are asked', async () => {
    const app = createTabbedApp();
    const [a, b] = await twoTabs(app);
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(b)).length === 4);
    a.online.value = true;
    b.online.value = true;

    const [okA, okB] = await Promise.all([a.stores.syncNow?.(), b.stores.syncNow?.()]);
    expect(okA).toBe(true);
    expect(okB).toBe(true);

    expect(a.writes()).toBeGreaterThan(0);
    expect(b.calls()).toBe(0);
    expect(inserts(app, 'worlds')).toBe(1);
    expect(app.backend.rows('worlds')).toHaveLength(1);
    expect(app.backend.rows('entities')).toHaveLength(3);
    expect(await outboxOf(a)).toEqual([]);
    expect(b.stores.sync.getState()).toMatchObject({ pendingOperations: 0, status: 'idle' });
    destroyAll(a, b);
  });

  it('a tab that enqueues while another syncs is safe: nothing is lost or sent twice', async () => {
    const app = createTabbedApp();
    const [a, b] = await twoTabs(app);
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(b)).length === 4);
    a.online.value = true;
    b.online.value = true;

    // The leader's run is in flight and waits at its first write.
    const release = a.holdWrites();
    const running = a.stores.syncNow?.();
    await settle(() => a.writes() > 0);
    // The other tab saves a scenario meanwhile.
    value(
      await b.stores.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })),
    );
    await settle(async () => (await outboxOf(b)).length >= 5);
    release();
    expect(await running).toBe(true);

    await settle(() => app.backend.rows('scenarios').length === 1);
    await settle(async () => (await outboxOf(a)).length === 0);
    expect(inserts(app, 'worlds')).toBe(1);
    expect(app.backend.rows('entities')).toHaveLength(3);
    expect(app.backend.rows('scenarios')).toHaveLength(1);
    expect(b.writes()).toBe(0);
    destroyAll(a, b);
  });
});

describe('killing the leader', () => {
  it('before the project saw the operation: the next tab sends it once', async () => {
    const app = createTabbedApp();
    const [a, b] = await twoTabs(app);
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(b)).length === 4);
    a.online.value = true;
    b.online.value = true;
    a.holdWrites();
    void a.stores.syncNow?.();
    await settle(async () => (await outboxOf(b)).some((op) => op.state === 'in_progress'));

    a.kill();
    await app.browser.flush();

    await settle(async () => (await outboxOf(b)).length === 0);
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(b.tab.id);
    expect(inserts(app, 'worlds')).toBe(1);
    expect(app.backend.rows('worlds')).toHaveLength(1);
    expect(app.backend.rows('entities')).toHaveLength(3);
    expect(app.backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });
    destroyAll(b);
  });

  it('after the project committed but before the answer arrived: no duplicate rows', async () => {
    const app = createTabbedApp();
    const [a, b] = await twoTabs(app);
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(b)).length === 4);
    a.online.value = true;
    b.online.value = true;
    a.loseResponses();
    void a.stores.syncNow?.();
    await settle(() => app.backend.rows('worlds').length === 1);
    // The world row is stored, and the operation that stored it is still `in_progress`.
    expect((await outboxOf(b)).filter((op) => op.state === 'in_progress')).toHaveLength(1);

    a.kill();
    await app.browser.flush();

    await settle(async () => (await outboxOf(b)).length === 0);
    // The same operation was sent again by the new leader and the project ignored the repeat.
    expect(inserts(app, 'worlds')).toBe(2);
    expect(app.backend.rows('worlds')).toHaveLength(1);
    expect(app.backend.rows('entities')).toHaveLength(3);
    expect(app.backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });
    destroyAll(b);
  });

  it('answers a "Sync now" that the dead leader had taken', async () => {
    const app = createTabbedApp();
    const [a, b] = await twoTabs(app);
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(b)).length === 4);
    a.online.value = true;
    b.online.value = true;
    a.holdWrites();

    const asked = b.stores.syncNow?.();
    await settle(() => a.writes() > 0);
    a.kill();
    await app.browser.flush();

    expect(await asked).toBe(true);
    expect(app.backend.rows('worlds')).toHaveLength(1);
    expect(await outboxOf(b)).toEqual([]);
    destroyAll(b);
  });

  it('a tab opened after the leader died continues the work', async () => {
    const app = createTabbedApp();
    const a = app.open('a', { online: false });
    await app.browser.flush();
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(a)).length === 4);
    a.kill();
    await app.browser.flush();

    const later = app.open('later');
    await settle(() => app.backend.rows('worlds').length === 1);
    await settle(async () => (await outboxOf(later)).length === 0);
    expect(app.backend.rows('entities')).toHaveLength(3);
    destroyAll(later);
  });
});

describe('a tab of another user', () => {
  it('keeps its own leader, its own queue and its own channel', async () => {
    const app = createTabbedApp();
    const [a, b] = await twoTabs(app);
    const other = app.open('other', { userId: OTHER_USER, online: false });
    await app.browser.flush();
    expect(app.browser.holder(leaderLockName(OTHER_USER))).toBe(other.tab.id);

    value(await other.stores.repositories.worlds.createWorld(makeWorld({ id: W2 })));
    await settle(async () => (await outboxOf(other)).length === 4);
    // Nothing of that user's writes shows up in the first user's tabs.
    expect(a.stores.sync.getState().pendingOperations).toBe(0);
    expect(b.stores.sync.getState().pendingOperations).toBe(0);

    a.kill();
    await app.browser.flush();
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(b.tab.id);
    expect(app.browser.holder(leaderLockName(OTHER_USER))).toBe(other.tab.id);
    expect((await outboxOf(other)).every((op) => op.state === 'queued')).toBe(true);

    const callsOfB = b.calls();
    other.online.value = true;
    expect(await other.stores.syncNow?.()).toBe(true);
    expect(app.backend.rows('worlds').map((r) => r.id)).toEqual([W2]);
    expect(b.calls()).toBe(callsOfB);
    destroyAll(b, other);
  });
});

describe('without Web Locks', () => {
  it('two tabs may both sync, and the account still holds one copy', async () => {
    const app = createTabbedApp();
    const a = app.open('a', { locks: false, online: false });
    const b = app.open('b', { locks: false, online: false });
    await app.browser.flush();
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(b)).length === 4);
    a.online.value = true;
    b.online.value = true;
    await Promise.all([a.stores.syncNow?.(), b.stores.syncNow?.()]);
    await settle(async () => (await outboxOf(a)).length === 0);
    expect(app.backend.rows('worlds')).toHaveLength(1);
    expect(app.backend.rows('entities')).toHaveLength(3);
    destroyAll(a, b);
  });
});
