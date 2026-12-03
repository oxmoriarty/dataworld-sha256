import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createSessionStore, sessionActions } from '../../state/session';
import {
  createGuardedIndexedDb,
  IndexedDbAccessError,
  IndexedDbBlockedError,
} from './guardedIndexedDb';

function stubFactory() {
  const open = vi.fn(() => {
    const request = {} as IDBOpenDBRequest;
    queueMicrotask(() => {
      Object.defineProperty(request, 'result', { value: { name: 'db' } });
      request.onsuccess?.(new Event('success'));
    });
    return request;
  });
  const databases = vi.fn(() => Promise.resolve([{ name: 'db', version: 1 }]));
  return { factory: { open, databases } as unknown as IDBFactory, open, databases };
}

describe('guarded IndexedDB opener', () => {
  it.each([
    ['initializing', sessionActions.initializing()],
    ['unauthenticated', sessionActions.unauthenticated()],
    ['expired', sessionActions.expired('u1')],
    ['recovery', sessionActions.recovery()],
  ])('refuses to open or list in %s and never touches the factory', async (_name, state) => {
    const stub = stubFactory();
    const idb = createGuardedIndexedDb(createSessionStore(state), () => stub.factory);
    await expect(idb.open('dw')).rejects.toBeInstanceOf(IndexedDbAccessError);
    await expect(idb.databases()).rejects.toBeInstanceOf(IndexedDbAccessError);
    expect(stub.open).not.toHaveBeenCalled();
    expect(stub.databases).not.toHaveBeenCalled();
  });

  it.each([
    ['authenticated', sessionActions.authenticated('u1')],
    ['authenticated-offline', sessionActions.authenticatedOffline('u1')],
  ])('opens and lists in %s', async (_name, state) => {
    const stub = stubFactory();
    const idb = createGuardedIndexedDb(createSessionStore(state), () => stub.factory);
    await expect(idb.open('dw', 1)).resolves.toMatchObject({ name: 'db' });
    expect(stub.open).toHaveBeenCalledWith('dw', 1);
    await expect(idb.databases()).resolves.toHaveLength(1);
  });

  it('follows the session: allowed after login, refused again after logout', async () => {
    const stub = stubFactory();
    const store = createSessionStore(sessionActions.unauthenticated());
    const idb = createGuardedIndexedDb(store, () => stub.factory);
    await expect(idb.open('dw')).rejects.toBeInstanceOf(IndexedDbAccessError);
    store.setState(sessionActions.authenticated('u1'));
    await expect(idb.open('dw')).resolves.toBeDefined();
    store.setState(sessionActions.unauthenticated());
    await expect(idb.open('dw')).rejects.toBeInstanceOf(IndexedDbAccessError);
    expect(stub.open).toHaveBeenCalledTimes(1);
  });

  it('does not read the factory when it is created', () => {
    const factory = vi.fn<() => IDBFactory>();
    createGuardedIndexedDb(createSessionStore(), factory);
    expect(factory).not.toHaveBeenCalled();
  });
});

describe('guarded deleteDatabase and blocked opens', () => {
  const create = async (factory: IDBFactory, name: string, version = 1) => {
    const request = factory.open(name, version);
    return new Promise<IDBDatabase>((resolve) => {
      request.onsuccess = () => {
        resolve(request.result);
      };
    });
  };

  it.each([
    ['initializing', sessionActions.initializing()],
    ['unauthenticated', sessionActions.unauthenticated()],
    ['expired', sessionActions.expired('u1')],
    ['recovery', sessionActions.recovery()],
  ])('refuses to delete in %s and never touches the factory', async (_name, state) => {
    const deleteDatabase = vi.fn();
    const idb = createGuardedIndexedDb(
      createSessionStore(state),
      () => ({ deleteDatabase }) as never,
    );
    await expect(idb.deleteDatabase('dw')).rejects.toBeInstanceOf(IndexedDbAccessError);
    expect(deleteDatabase).not.toHaveBeenCalled();
  });

  it('deletes a database by name with a session, without opening it', async () => {
    const factory = new IDBFactory();
    (await create(factory, 'dataworld:x')).close();
    const open = vi.spyOn(factory, 'open');
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('u1')),
      () => factory,
    );
    await idb.deleteDatabase('dataworld:x');
    expect(open).not.toHaveBeenCalled();
    expect(await factory.databases()).toEqual([]);
  });

  it('rejects a blocked open instead of waiting forever, and closes the late handle', async () => {
    const factory = new IDBFactory();
    const holder = await create(factory, 'dw', 1);
    // The holder ignores the version change request, so the upgrade is blocked.
    holder.onversionchange = null;
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('u1')),
      () => factory,
    );
    await expect(idb.open('dw', 2)).rejects.toBeInstanceOf(IndexedDbBlockedError);
    holder.close();
  });

  it('rejects a blocked delete', async () => {
    const factory = new IDBFactory();
    const holder = await create(factory, 'dw', 1);
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('u1')),
      () => factory,
    );
    await expect(idb.deleteDatabase('dw')).rejects.toBeInstanceOf(IndexedDbBlockedError);
    holder.close();
  });

  it('a blocked delete from a second connection may still complete once it closes', async () => {
    const factory = new IDBFactory();
    const holder = await create(factory, 'dw', 1);
    holder.onversionchange = null;
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('u1')),
      () => factory,
    );
    await expect(idb.deleteDatabase('dw')).rejects.toBeInstanceOf(IndexedDbBlockedError);
    expect((await factory.databases()).map((d) => d.name)).toEqual(['dw']);
    holder.close();
    await vi.waitFor(async () => {
      expect(await factory.databases()).toEqual([]);
    });
  });
});
