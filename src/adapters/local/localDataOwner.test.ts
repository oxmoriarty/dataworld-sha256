// idb needs the IDB constructors as globals. Each test still injects its own IDBFactory.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createSessionStore, sessionActions, type SessionState } from '../../state/session';
import { createLocalDataOwner, type StorageManagerLike } from './localDataOwner';
import { UserDatabaseAccessError } from './openUserDatabase';
import { STORE } from './schema';

const names = async (f: IDBFactory) => (await f.databases()).map((d) => d.name);

/** Records every database name passed to `open`, so tests can prove a database was never opened. */
function spyFactory() {
  const factory = new IDBFactory();
  const opened: string[] = [];
  const open = factory.open.bind(factory);
  factory.open = (name: string, version?: number) => {
    opened.push(name);
    return open(name, version);
  };
  return { factory, opened };
}

function setup(state: SessionState, extra: { online?: boolean } = {}) {
  const spy = spyFactory();
  const session = createSessionStore(state);
  let online = extra.online ?? true;
  const clearRuntimeCaches = vi.fn(() => Promise.resolve());
  const owner = createLocalDataOwner({
    session,
    factory: () => spy.factory,
    isOnline: () => online,
    clearRuntimeCaches,
  });
  const stop = owner.start();
  return {
    ...spy,
    session,
    owner,
    stop,
    clearRuntimeCaches,
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

async function seed(owner: ReturnType<typeof setup>['owner'], userId: string, worldId: string) {
  const db = await owner.open(userId);
  if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
  await db.db.put(STORE.worlds, { id: worldId, name: 'x' });
  return db;
}

async function addOutbox(owner: ReturnType<typeof setup>['owner'], userId: string, n: number) {
  const db = await owner.open(userId);
  if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
  for (let i = 0; i < n; i += 1) {
    await db.db.add(STORE.outbox, {
      id: `op-${String(i)}`,
      userId,
      worldId: 'w',
      kind: 'world.create',
      payload: {},
      state: 'pending',
    });
  }
}

describe('local data owner', () => {
  it('creates and opens no database before a session or when nothing asks for one', async () => {
    const s = setup(sessionActions.unauthenticated());
    await expect(s.owner.open('A')).rejects.toBeInstanceOf(UserDatabaseAccessError);
    expect(await s.owner.inspect('A')).toEqual({
      exists: false,
      pendingOperations: 0,
      cloudUnreachable: false,
    });
    expect(await s.owner.hasForeignData('A')).toBe(false);
    s.session.setState(sessionActions.authenticated('A'));
    expect((await s.owner.inspect('A')).exists).toBe(false);
    expect(s.opened).toEqual([]);
    expect(await names(s.factory)).toEqual([]);
    s.stop();
  });

  it('purge closes the database and deletes it, and offers a fresh empty one afterwards', async () => {
    const s = setup(sessionActions.authenticated('A'));
    const db = await seed(s.owner, 'A', 'w1');
    expect(await names(s.factory)).toEqual(['dataworld:A']);
    const result = await s.owner.purge('A', { clearRuntimeCaches: true });
    expect(result).toEqual({ ok: true });
    expect(await names(s.factory)).toEqual([]);
    expect(() => {
      db.close();
    }).not.toThrow();
    await expect(db.db.get(STORE.worlds, 'w1')).rejects.toThrow();
    expect(s.clearRuntimeCaches).toHaveBeenCalledOnce();
    const again = await s.owner.open('A');
    if (again.kind !== 'indexeddb') throw new Error('expected IndexedDB');
    expect(await again.db.get(STORE.worlds, 'w1')).toBeUndefined();
    s.stop();
  });

  it('purge leaves the runtime caches alone unless asked', async () => {
    const s = setup(sessionActions.authenticated('A'));
    await seed(s.owner, 'A', 'w1');
    await s.owner.purge('A');
    expect(s.clearRuntimeCaches).not.toHaveBeenCalled();
    s.stop();
  });

  it('keep (seal) closes the handle and leaves the data on disk', async () => {
    const s = setup(sessionActions.authenticated('A'));
    const db = await seed(s.owner, 'A', 'w1');
    await s.owner.seal('A');
    expect(await names(s.factory)).toEqual(['dataworld:A']);
    await expect(db.db.get(STORE.worlds, 'w1')).rejects.toThrow();
    // Same user: opens again with the data intact.
    const again = await s.owner.open('A');
    if (again.kind !== 'indexeddb') throw new Error('expected IndexedDB');
    expect(await again.db.get(STORE.worlds, 'w1')).toMatchObject({ id: 'w1' });
    s.stop();
  });

  describe('purge while the cloud is unreachable', () => {
    it.each([
      [
        'navigator.onLine is false',
        () => ({ state: sessionActions.authenticated('A'), online: false }),
      ],
      [
        'the session is authenticated-offline',
        () => ({ state: sessionActions.authenticatedOffline('A'), online: true }),
      ],
      [
        'the cloud reports server errors',
        () => ({ state: sessionActions.authenticatedOffline('A', true), online: true }),
      ],
    ])('is refused by default when %s', async (_name, make) => {
      const { state, online } = make();
      const s = setup(state, { online });
      await seed(s.owner, 'A', 'w1');
      expect((await s.owner.inspect('A')).cloudUnreachable).toBe(true);
      expect(await s.owner.purge('A')).toEqual({
        ok: false,
        reason: 'cloud_unreachable_unconfirmed',
      });
      expect(await s.owner.purge('A', { confirmCloudUnreachable: false })).toEqual({
        ok: false,
        reason: 'cloud_unreachable_unconfirmed',
      });
      expect(await names(s.factory)).toEqual(['dataworld:A']);
      const db = await s.owner.open('A');
      if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
      expect(await db.db.get(STORE.worlds, 'w1')).toMatchObject({ id: 'w1' });
      // Only the explicit confirmation purges.
      expect(await s.owner.purge('A', { confirmCloudUnreachable: true })).toEqual({ ok: true });
      expect(await names(s.factory)).toEqual([]);
      s.stop();
    });

    it('purges by default again once the cloud is back', async () => {
      const s = setup(sessionActions.authenticated('A'), { online: false });
      await seed(s.owner, 'A', 'w1');
      expect((await s.owner.purge('A')).ok).toBe(false);
      s.setOnline(true);
      expect(await s.owner.purge('A')).toEqual({ ok: true });
      s.stop();
    });
  });

  it('refuses to purge without a session for exactly this user', async () => {
    const s = setup(sessionActions.authenticated('A'));
    await seed(s.owner, 'A', 'w1');
    expect(await s.owner.purge('B')).toEqual({ ok: false, reason: 'no_session' });
    s.session.setState(sessionActions.unauthenticated());
    expect(await s.owner.purge('A')).toEqual({ ok: false, reason: 'no_session' });
    expect(await names(s.factory)).toEqual(['dataworld:A']);
    s.stop();
  });

  describe('session end', () => {
    it.each([
      ['expiry', sessionActions.expired('A')],
      ['revocation or logout', sessionActions.unauthenticated()],
      ['password recovery', sessionActions.recovery()],
    ])('seals on %s: handle closed, data kept, nothing read or deleted', async (_n, ended) => {
      const s = setup(sessionActions.authenticated('A'));
      const db = await seed(s.owner, 'A', 'w1');
      const openedBefore = s.opened.length;
      s.session.setState(ended);
      await vi.waitFor(async () => {
        await expect(db.db.get(STORE.worlds, 'w1')).rejects.toThrow();
      });
      expect(await names(s.factory)).toEqual(['dataworld:A']);
      expect(s.opened.length).toBe(openedBefore);
      expect(s.clearRuntimeCaches).not.toHaveBeenCalled();
      // No way in while sealed.
      await expect(s.owner.open('A')).rejects.toBeInstanceOf(UserDatabaseAccessError);
      expect(await s.owner.purge('A')).toEqual({ ok: false, reason: 'no_session' });
      s.stop();
    });

    it('the same user resumes with data and outbox intact after expiry', async () => {
      const s = setup(sessionActions.authenticated('A'));
      await seed(s.owner, 'A', 'w1');
      await addOutbox(s.owner, 'A', 2);
      s.session.setState(sessionActions.expired('A'));
      s.session.setState(sessionActions.authenticated('A'));
      const status = await s.owner.inspect('A');
      expect(status).toMatchObject({ exists: true, pendingOperations: 2 });
      const db = await s.owner.open('A');
      if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
      expect(await db.db.get(STORE.worlds, 'w1')).toMatchObject({ id: 'w1' });
      s.stop();
    });

    it('recovery never purges or unseals: nothing opens during recovery, data is there after', async () => {
      const s = setup(sessionActions.authenticated('A'));
      await seed(s.owner, 'A', 'w1');
      s.session.setState(sessionActions.recovery());
      await expect(s.owner.open('A')).rejects.toBeInstanceOf(UserDatabaseAccessError);
      s.session.setState(sessionActions.authenticated('A'));
      expect(await names(s.factory)).toEqual(['dataworld:A']);
      const db = await s.owner.open('A');
      if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
      expect(await db.db.get(STORE.worlds, 'w1')).toMatchObject({ id: 'w1' });
      s.stop();
    });
  });

  describe('account switching', () => {
    it("user B never reads user A's data or outbox, and A's database is never opened", async () => {
      const s = setup(sessionActions.authenticated('A'));
      await seed(s.owner, 'A', 'wA');
      await addOutbox(s.owner, 'A', 3);
      await s.owner.seal('A');
      s.session.setState(sessionActions.unauthenticated());
      s.session.setState(sessionActions.authenticated('B'));
      s.opened.length = 0;

      await expect(s.owner.open('A')).rejects.toBeInstanceOf(UserDatabaseAccessError);
      expect(await s.owner.inspect('A')).toMatchObject({ exists: false, pendingOperations: 0 });
      expect((await s.owner.inspect('B')).exists).toBe(false);

      const b = await s.owner.open('B');
      if (b.kind !== 'indexeddb') throw new Error('expected IndexedDB');
      expect(b.name).toBe('dataworld:B');
      expect(await b.db.getAll(STORE.worlds)).toEqual([]);
      expect(await b.db.count(STORE.outbox)).toBe(0);
      expect(await s.owner.hasForeignData('B')).toBe(true);
      expect(s.opened).toEqual(['dataworld:B']);
      s.stop();
    });

    it('closes the previous handle when the user changes without a sign-out in between', async () => {
      const s = setup(sessionActions.authenticated('A'));
      const a = await seed(s.owner, 'A', 'wA');
      s.session.setState(sessionActions.authenticated('B'));
      await vi.waitFor(async () => {
        await expect(a.db.get(STORE.worlds, 'wA')).rejects.toThrow();
      });
      s.stop();
    });

    it('detects other databases by name only and deletes them without opening them', async () => {
      const s = setup(sessionActions.authenticated('A'));
      await seed(s.owner, 'A', 'wA');
      await seed(s.owner, 'A', 'wA2');
      await s.owner.seal('A');
      s.session.setState(sessionActions.authenticated('B'));
      await (async () => {
        const request = s.factory.open('unrelated', 1);
        await new Promise((resolve) => {
          request.onsuccess = resolve;
        });
        request.result.close();
      })();
      s.opened.length = 0;
      expect(await s.owner.hasForeignData('B')).toBe(true);
      expect(await s.owner.deleteForeignData('B')).toEqual({ ok: true });
      expect(s.opened).toEqual([]);
      expect(await s.owner.hasForeignData('B')).toBe(false);
      // Only app databases of other accounts go.
      expect(await names(s.factory)).toEqual(['unrelated']);
      s.stop();
    });

    it('with no name list and a failing probe, creates nothing and does not claim a delete', async () => {
      const s = setup(sessionActions.authenticated('A'));
      (s.factory as unknown as { databases?: unknown }).databases = undefined;
      s.factory.open = () => {
        throw new Error('storage blocked');
      };
      s.opened.length = 0;
      expect(await s.owner.inspect('A')).toEqual({
        exists: true,
        pendingOperations: null,
        cloudUnreachable: false,
      });
      expect(await s.owner.deleteForeignData('A')).toEqual({ ok: false, reason: 'failed' });
      expect(await s.owner.canListOtherAccounts('A')).toBe(false);
      s.stop();
    });

    it('with no name list, the own-database probe answers and creates nothing', async () => {
      const s = setup(sessionActions.authenticated('A'));
      const list = s.factory.databases.bind(s.factory);
      s.factory.databases = () => Promise.reject(new Error('unsupported'));
      expect(await s.owner.inspect('A')).toEqual({
        exists: false,
        pendingOperations: 0,
        cloudUnreachable: false,
      });
      expect((await list()).map((d) => d.name)).toEqual([]);
      s.stop();
    });

    it('does not call the own database foreign, and refuses to delete without a session', async () => {
      const s = setup(sessionActions.authenticated('A'));
      await seed(s.owner, 'A', 'wA');
      expect(await s.owner.hasForeignData('A')).toBe(false);
      expect(await s.owner.deleteForeignData('B')).toEqual({ ok: false, reason: 'no_session' });
      expect(await names(s.factory)).toEqual(['dataworld:A']);
      s.stop();
    });
  });

  describe('outbox read seam', () => {
    it('counts the outbox of the signed-in user without creating a database', async () => {
      const s = setup(sessionActions.authenticated('A'));
      expect(await s.owner.inspect('A')).toMatchObject({ exists: false, pendingOperations: 0 });
      await addOutbox(s.owner, 'A', 2);
      expect(await s.owner.inspect('A')).toEqual({
        exists: true,
        pendingOperations: 2,
        cloudUnreachable: false,
      });
      s.stop();
    });
  });

  describe('storage', () => {
    const make = (storage: StorageManagerLike | undefined) =>
      createLocalDataOwner({
        session: createSessionStore(sessionActions.authenticated('A')),
        factory: () => new IDBFactory(),
        storage: () => storage,
      });

    it('reports usage and quota', async () => {
      const owner = make({
        estimate: () => Promise.resolve({ usage: 10, quota: 100 }),
        persisted: () => Promise.resolve(true),
      });
      expect(await owner.storageInfo()).toEqual({ usage: 10, quota: 100, persisted: true });
    });

    it('reports nothing when the browser has no storage manager', async () => {
      const owner = make(undefined);
      expect(await owner.storageInfo()).toEqual({ usage: null, quota: null, persisted: null });
      expect(await owner.requestPersistence()).toBe('unsupported');
    });

    it('reports granted only when the browser grants', async () => {
      expect(await make({ persist: () => Promise.resolve(true) }).requestPersistence()).toBe(
        'granted',
      );
      expect(await make({ persist: () => Promise.resolve(false) }).requestPersistence()).toBe(
        'denied',
      );
      expect(
        await make({ persist: () => Promise.reject(new Error('x')) }).requestPersistence(),
      ).toBe('denied');
    });
  });
});
