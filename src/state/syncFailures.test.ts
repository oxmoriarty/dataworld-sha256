// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createLocalDataOwner } from '../adapters/local/localDataOwner';
import { W1, value } from '../testing/cloudWorldFixtures';
import { createFakeCloudBackend, TEST_USER } from '../testing/fakeCloud';
import { makeWorld } from '../testing/repository-contract';
import { createSyncedStores } from './protectedStores';
import { createSessionStore, sessionActions } from './session';

function device() {
  const backend = createFakeCloudBackend();
  const factory = new IDBFactory();
  const session = createSessionStore(sessionActions.authenticated(TEST_USER));
  const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
  const online = { value: true };
  const make = () =>
    createSyncedStores(TEST_USER, backend.cloud, owner, {
      sessionUserId: () => TEST_USER,
      isOnline: () => online.value,
    });
  return { backend, session, make, online };
}

const settle = async (check: () => boolean | Promise<boolean>, timeout = 1500) =>
  vi.waitFor(
    async () => {
      expect(await check()).toBe(true);
    },
    { timeout },
  );

describe('the sync controller under failure', () => {
  it('says "cloud unavailable" for a paused project, keeps the session and the device copy, and retries by itself', async () => {
    const d = device();
    d.backend.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 540,
      error: { code: '', message: '', details: '', hint: '' },
    });
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().status === 'cloud_unavailable');
    expect(d.session.getState().status).toBe('authenticated');
    expect(stores.sync.getState().pendingOperations).toBe(4);
    expect(value(await stores.repositories.worlds.getWorld(W1)).id).toBe(W1);
    // The backoff timer tries again without anyone asking, and the queue drains.
    await settle(() => d.backend.backend.rows('worlds').length === 1, 4000);
    await settle(() => stores.sync.getState().pendingOperations === 0);
    expect(stores.sync.getState().status).toBe('idle');
    stores.destroy();
  });

  it('shows that the queue waits for a new sign-in when the cloud refuses the session, and loses nothing', async () => {
    const d = device();
    d.backend.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 401,
      error: { code: 'PGRST301', message: 'JWT expired', details: '', hint: '' },
    });
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().hold === 'auth_required');
    expect(stores.sync.getState().pendingOperations).toBe(4);
    expect(await stores.syncNow?.()).toBe(true);
    expect(stores.sync.getState().hold).toBeNull();
    expect(d.backend.backend.rows('worlds')).toHaveLength(1);
    stores.destroy();
  });

  it('can be paused and resumed, and sends nothing while paused', async () => {
    const d = device();
    d.online.value = false;
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    d.online.value = true;
    stores.outbox?.pause();
    expect(await stores.syncNow?.()).toBe(false);
    expect(d.backend.backend.rows('worlds')).toHaveLength(0);
    stores.outbox?.resume();
    expect(await stores.syncNow?.()).toBe(true);
    expect(d.backend.backend.rows('worlds')).toHaveLength(1);
    stores.destroy();
  });

  it('lists a failed operation, retries it and discards it only as planned', async () => {
    const d = device();
    d.backend.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 403,
      error: { code: '42501', message: 'denied', details: '', hint: '' },
    });
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await settle(() => stores.sync.getState().attentionOperations === 1);
    const [issue] = (await stores.outbox?.issues()) ?? [];
    expect(issue).toMatchObject({ kind: 'world.create', state: 'failed', waiting: 3 });
    const plan = await stores.outbox?.planDiscard(issue?.seq ?? -1);
    expect(plan?.lost).toEqual(['1 new world saved only on this device']);
    expect(await stores.outbox?.retry(issue?.seq ?? -1)).toBe(true);
    await settle(() => d.backend.backend.rows('worlds').length === 1);
    await settle(() => stores.sync.getState().attentionOperations === 0);
    stores.destroy();
  });

  it('clears the queue on request without touching the device copy', async () => {
    const d = device();
    d.online.value = false;
    const stores = d.make();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await stores.outbox?.clearQueue();
    expect(await stores.outbox?.issues()).toEqual([]);
    d.online.value = true;
    await stores.syncNow?.();
    expect(d.backend.backend.rows('worlds')).toHaveLength(0);
    expect(value(await stores.repositories.worlds.getWorld(W1)).id).toBe(W1);
    stores.destroy();
  });
});
