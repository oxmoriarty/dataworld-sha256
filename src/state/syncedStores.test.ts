// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createLocalDataOwner } from '../adapters/local/localDataOwner';
import { createFakeCloudBackend, TEST_USER } from '../testing/fakeCloud';
import { makeScenario, makeWorld } from '../testing/repository-contract';
import { W1, value } from '../testing/cloudWorldFixtures';
import { createSyncedStores } from './protectedStores';
import { createSessionStore, sessionActions } from './session';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function device(backend = createFakeCloudBackend()) {
  const factory = new IDBFactory();
  const session = createSessionStore(sessionActions.authenticated(TEST_USER));
  const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
  const online = { value: true };
  const make = () =>
    createSyncedStores(TEST_USER, backend.cloud, owner, {
      sessionUserId: () => TEST_USER,
      isOnline: () => online.value,
    });
  return { backend, owner, online, make, factory };
}

const settle = async (check: () => boolean | Promise<boolean>) =>
  vi.waitFor(async () => {
    expect(await check()).toBe(true);
  });

describe('stores that keep worlds on the device and sync them', () => {
  it('saves offline on the device, then reaches the account after reconnecting', async () => {
    const d = device();
    d.online.value = false;
    const stores = d.make();
    expect(stores.deviceSync).toBe(true);
    expect(stores.provenanceStorage).toBe('device-sync');
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(
      await stores.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })),
    );

    // Nothing reached the account. The device says what is waiting.
    await settle(() => stores.sync.getState().pendingOperations === 5);
    expect(d.backend.backend.rows('worlds')).toHaveLength(0);
    expect(stores.world.getState().worlds.map((w) => w.location)).toEqual(['device-queued']);
    expect(stores.sync.getState().status).toBe('offline');

    d.online.value = true;
    expect(await stores.syncNow?.()).toBe(true);
    expect(d.backend.backend.rows('worlds')[0]).toMatchObject({
      id: W1,
      import_status: 'complete',
    });
    expect(d.backend.backend.rows('scenarios')).toHaveLength(1);
    expect(stores.sync.getState()).toMatchObject({
      status: 'idle',
      pendingOperations: 0,
      attentionOperations: 0,
    });
    expect(stores.sync.getState().lastSyncedAt).not.toBeNull();
    expect(stores.world.getState().worlds.map((w) => w.location)).toEqual(['cloud-synced']);
    stores.destroy();
  });

  it('pushes a change shortly after it is made when online', async () => {
    const d = device();
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => d.backend.backend.rows('worlds').length === 1);
    await settle(() => stores.sync.getState().pendingOperations === 0);
    expect(stores.world.getState().worlds[0]?.location).toBe('cloud-synced');
    stores.destroy();
  });

  it('syncs when the browser comes back online', async () => {
    const d = device();
    d.online.value = false;
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().pendingOperations === 4);
    d.online.value = true;
    window.dispatchEvent(new Event('online'));
    await settle(() => d.backend.backend.rows('worlds').length === 1);
    stores.destroy();
  });

  it('shows offline at once when the browser goes offline, and syncs when it returns', async () => {
    const d = device();
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().lastSyncedAt !== null);
    d.online.value = false;
    window.dispatchEvent(new Event('offline'));
    expect(stores.sync.getState().status).toBe('offline');
    d.online.value = true;
    window.dispatchEvent(new Event('online'));
    await settle(() => stores.sync.getState().status === 'idle');
    stores.destroy();
  });

  it('syncs when the tab becomes visible after 60 seconds hidden, and not after less', async () => {
    const d = device();
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().lastSyncedAt !== null);
    const first = stores.sync.getState().lastSyncedAt ?? 0;
    const state = vi.spyOn(document, 'visibilityState', 'get');
    const clock = vi.spyOn(Date, 'now');
    const at = (ms: number, visibility: 'hidden' | 'visible') => {
      clock.mockReturnValue(ms);
      state.mockReturnValue(visibility);
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const base = first + 1000;
    at(base, 'hidden');
    at(base + 59_000, 'visible');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stores.sync.getState().lastSyncedAt).toBe(first);
    at(base + 100_000, 'hidden');
    at(base + 161_000, 'visible');
    await settle(() => (stores.sync.getState().lastSyncedAt ?? 0) > first);
    vi.restoreAllMocks();
    stores.destroy();
  });

  it('shows a world another device saved, after the pull, and opens it offline', async () => {
    const backend = createFakeCloudBackend();
    const first = device(backend);
    const a = first.make();
    value(await a.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => backend.backend.rows('worlds').length === 1);
    await settle(() => a.sync.getState().pendingOperations === 0);
    a.destroy();

    const second = device(backend);
    const b = second.make();
    await settle(() => b.world.getState().worlds.length === 1);
    expect(b.world.getState().worlds[0]?.location).toBe('cloud-synced');
    await settle(() => b.sync.getState().lastSyncedAt !== null);
    second.online.value = false;
    expect(value(await b.repositories.worlds.getWorld(W1)).entities).toHaveLength(3);
    b.destroy();
  });

  it('keeps the world list when a world is deleted on the device and sends the delete', async () => {
    const d = device();
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => d.backend.backend.rows('worlds').length === 1);
    value(await stores.repositories.worlds.deleteWorld(W1));
    await settle(() => d.backend.backend.rows('worlds').length === 0);
    await settle(() => stores.world.getState().worlds.length === 0);
    stores.destroy();
  });

  it('stops syncing when the bundle is destroyed', async () => {
    const d = device();
    d.online.value = false;
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().pendingOperations === 4);
    stores.destroy();
    d.online.value = true;
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 50));
    expect(d.backend.backend.rows('worlds')).toHaveLength(0);
  });
});
