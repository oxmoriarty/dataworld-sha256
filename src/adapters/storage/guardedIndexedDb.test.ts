import { describe, expect, it, vi } from 'vitest';
import { createSessionStore, sessionActions } from '../../state/session';
import { createGuardedIndexedDb, IndexedDbAccessError } from './guardedIndexedDb';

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
