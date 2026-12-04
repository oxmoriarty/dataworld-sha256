// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createCrossTabSync } from '../app/auth/crossTab';
import { OTHER_USER } from '../testing/fakeCloud';
import { createTabbedApp, type TabbedTab } from '../testing/tabbedApp';
import { makeWorld } from '../testing/repository-contract';
import { W1, value } from '../testing/cloudWorldFixtures';
import { leaderLockName } from '../services/sync/leader';
import { sessionActions } from './session';
import { TEST_USER } from '../testing/fakeCloud';

const settle = (check: () => boolean | Promise<boolean>) =>
  vi.waitFor(async () => {
    expect(await check()).toBe(true);
  });

/** Opens two tabs in order and lets the first take the lock and finish its start-up sync. */
async function openTabs(app: ReturnType<typeof createTabbedApp>): Promise<[TabbedTab, TabbedTab]> {
  const a = app.open('a');
  await app.browser.flush();
  const b = app.open('b');
  await app.browser.flush();
  await settle(() => a.stores.sync.getState().lastSyncedAt !== null);
  return [a, b];
}

async function outboxOf(t: TabbedTab) {
  const local = await t.owner.syncFor(t.userId, false);
  return local ? await local.outbox.list() : [];
}

describe('tabs of one user', () => {
  it('only the leader pushes; a write in a follower is sent by the leader', async () => {
    const app = createTabbedApp();
    const [a, b] = await openTabs(app);
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(a.tab.id);
    const before = b.calls();

    value(await b.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => app.backend.rows('worlds').length === 1);
    await settle(() => a.stores.sync.getState().pendingOperations === 0);

    expect(a.writes()).toBeGreaterThan(0);
    expect(b.writes()).toBe(0);
    expect(b.calls()).toBe(before);
    a.stores.destroy();
    b.stores.destroy();
  });

  it('a follower refreshes its view after the leader ended a run', async () => {
    const app = createTabbedApp();
    const [a, b] = await openTabs(app);
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => app.backend.rows('worlds').length === 1);
    await settle(() => b.stores.sync.getState().pendingOperations === 0);
    await settle(() => b.stores.world.getState().worlds.length === 1);
    expect(b.stores.world.getState().worlds[0]?.location).toBe('cloud-synced');
    expect(b.stores.sync.getState().lastSyncedAt).not.toBeNull();
    a.stores.destroy();
    b.stores.destroy();
  });

  it('a follower sees a local write of the leader at once, as pending', async () => {
    const app = createTabbedApp();
    const [a, b] = await openTabs(app);
    a.online.value = false;
    b.online.value = false;
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => b.stores.sync.getState().pendingOperations === 4);
    expect(b.stores.world.getState().worlds.map((w) => w.location)).toEqual(['device-queued']);
    a.stores.destroy();
    b.stores.destroy();
  });

  it('"Sync now" in a follower is run by the leader', async () => {
    const app = createTabbedApp();
    const [a, b] = await openTabs(app);
    const leaderCalls = a.calls();
    const followerCalls = b.calls();
    expect(await b.stores.syncNow?.()).toBe(true);
    expect(a.calls()).toBeGreaterThan(leaderCalls);
    expect(b.calls()).toBe(followerCalls);
    a.stores.destroy();
    b.stores.destroy();
  });

  it('"Sync now" takes over when the leader does not answer', async () => {
    const app = createTabbedApp();
    const a = app.open('a');
    await app.browser.flush();
    await settle(() => a.stores.sync.getState().lastSyncedAt !== null);
    const b = app.open('b', { ackTimeoutMs: 40 });
    await app.browser.flush();
    a.freeze();
    const followerCalls = b.calls();
    expect(await b.stores.syncNow?.()).toBe(true);
    expect(b.calls()).toBeGreaterThan(followerCalls);
    a.stores.destroy();
    b.stores.destroy();
  });

  it('the next tab becomes leader and continues when the leader closes', async () => {
    const app = createTabbedApp();
    const [a, b] = await openTabs(app);
    a.stores.destroy();
    await app.browser.flush();
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(b.tab.id);
    value(await b.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => app.backend.rows('worlds').length === 1);
    expect(b.writes()).toBeGreaterThan(0);
    b.stores.destroy();
  });

  it('a new leader returns operations the old leader left in progress to the queue', async () => {
    const app = createTabbedApp();
    const a = app.open('a', { online: false });
    const b = app.open('b', { online: false });
    await app.browser.flush();
    value(await a.stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(async () => (await outboxOf(a)).length === 4);
    const local = await a.owner.syncFor(a.userId, false);
    const [first] = await outboxOf(a);
    if (!first) throw new Error('expected a queued operation');
    await local?.outbox.update(first.seq, { state: 'in_progress', attempts: 1 });

    a.kill();
    await app.browser.flush();
    await settle(async () => (await outboxOf(b)).every((op) => op.state === 'queued'));
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(b.tab.id);
    // Nothing was sent: the new leader is offline. It only fixed the state.
    expect(app.backend.rows('worlds')).toHaveLength(0);
    b.stores.destroy();
  });

  it('without Web Locks every tab runs its own sync', async () => {
    const app = createTabbedApp();
    const a = app.open('a', { locks: false });
    const b = app.open('b', { locks: false });
    await settle(() => a.stores.sync.getState().lastSyncedAt !== null || a.calls() > 0);
    await settle(() => b.calls() > 0);
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBeNull();
    a.stores.destroy();
    b.stores.destroy();
  });

  it('a tab of another user has its own leader and is not affected', async () => {
    const app = createTabbedApp();
    const a = app.open('a');
    const other = app.open('other', { userId: OTHER_USER });
    await app.browser.flush();
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBe(a.tab.id);
    expect(app.browser.holder(leaderLockName(OTHER_USER))).toBe(other.tab.id);
    a.kill();
    await app.browser.flush();
    expect(app.browser.holder(leaderLockName(OTHER_USER))).toBe(other.tab.id);
    other.stores.destroy();
  });
});

describe('logout in one tab', () => {
  it('stops sync and closes the database in the other tab, which hands the lock on', async () => {
    const app = createTabbedApp();
    const a = app.open('a');
    const b = app.open('b');
    await app.browser.flush();
    await settle(() => a.stores.sync.getState().lastSyncedAt !== null);

    // Tab `a` signs out; its message reaches tab `b`, whose session ends and whose bundle is
    // removed by the manager, as in the app.
    const stopOwner = a.owner.start();
    const stopOwnerB = b.owner.start();
    const tabB = createCrossTabSync({
      onSignedOut: () => {
        b.session.setState(() => sessionActions.unauthenticated());
        b.stores.destroy();
      },
      openChannel: b.tab.openChannel,
    });
    const tabA = createCrossTabSync({
      onSignedOut: () => undefined,
      openChannel: a.tab.openChannel,
    });

    const callsB = b.calls();
    a.session.setState(() => sessionActions.unauthenticated());
    a.stores.destroy();
    tabA.announceSignedOut();
    await app.browser.flush();

    expect(b.session.getState().status).toBe('unauthenticated');
    // The database of that session is closed and not reopened for a session that is gone.
    expect(await b.owner.syncFor(b.userId, false)).toBeNull();
    expect(await a.owner.syncFor(a.userId, false)).toBeNull();
    expect(app.browser.holder(leaderLockName(TEST_USER))).toBeNull();
    expect(b.calls()).toBe(callsB);
    tabA.dispose();
    tabB.dispose();
    stopOwner();
    stopOwnerB();
  });
});
