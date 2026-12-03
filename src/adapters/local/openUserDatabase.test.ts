// idb needs the IDB constructors as globals. Each test still injects its own IDBFactory.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createSessionStore, sessionActions, type SessionState } from '../../state/session';
import { makeWorld } from '../../testing/repository-contract';
import { openUserDatabase, SchemaTooNewError, UserDatabaseAccessError } from './openUserDatabase';
import { SCHEMA_VERSION, STORE, userDatabaseName } from './schema';

const names = async (f: IDBFactory) => (await f.databases()).map((d) => d.name);

function setup(state: SessionState) {
  const factory = new IDBFactory();
  return { factory, session: createSessionStore(state), get: () => factory };
}

describe('openUserDatabase', () => {
  it.each([
    ['unauthenticated', sessionActions.unauthenticated()],
    ['initializing', sessionActions.initializing()],
    ['expired', sessionActions.expired('A')],
    ['recovery', sessionActions.recovery()],
  ])('throws without a usable session (%s) and creates nothing', async (_n, state) => {
    const s = setup(state);
    await expect(openUserDatabase('A', { session: s.session, factory: s.get })).rejects.toThrow(
      UserDatabaseAccessError,
    );
    expect(await names(s.factory)).toEqual([]);
  });

  it("refuses another user's id and creates no database for it", async () => {
    const s = setup(sessionActions.authenticated('A'));
    await expect(openUserDatabase('B', { session: s.session, factory: s.get })).rejects.toThrow(
      UserDatabaseAccessError,
    );
    expect(await names(s.factory)).toEqual([]);
    expect(await names(s.factory)).not.toContain(userDatabaseName('B'));
  });

  it('refuses an empty user id', async () => {
    const s = setup(sessionActions.authenticated(''));
    await expect(openUserDatabase('', { session: s.session, factory: s.get })).rejects.toThrow(
      UserDatabaseAccessError,
    );
  });

  it.each([
    ['authenticated', sessionActions.authenticated('A')],
    ['authenticated-offline', sessionActions.authenticatedOffline('A')],
  ])('opens dataworld:<userId> with every store when %s', async (_n, state) => {
    const s = setup(state);
    const db = await openUserDatabase('A', { session: s.session, factory: s.get });
    expect(db.kind).toBe('indexeddb');
    if (db.kind !== 'indexeddb') return;
    expect(db.name).toBe('dataworld:A');
    expect(await names(s.factory)).toEqual(['dataworld:A']);
    expect([...db.db.objectStoreNames].sort()).toEqual(Object.values(STORE).sort());
    expect(await db.db.get('meta', 'schemaVersion')).toEqual({
      key: 'schemaVersion',
      value: SCHEMA_VERSION,
    });
    db.close();
  });

  it('creates the outbox as schema only, ordered by seq with state and world indexes', async () => {
    const s = setup(sessionActions.authenticated('A'));
    const db = await openUserDatabase('A', { session: s.session, factory: s.get });
    if (db.kind !== 'indexeddb') throw new Error('expected persistent');
    const tx = db.db.transaction('outbox');
    expect(tx.store.keyPath).toBe('seq');
    expect(tx.store.autoIncrement).toBe(true);
    expect([...tx.store.indexNames].sort()).toEqual(['byId', 'byState', 'byWorld']);
    expect(await tx.store.count()).toBe(0);
    db.close();
  });

  it('keeps two users in separate databases', async () => {
    const factory = new IDBFactory();
    const session = createSessionStore(sessionActions.authenticated('A'));
    const a = await openUserDatabase('A', { session, factory: () => factory });
    await a.repositories.worlds.createWorld(makeWorld());
    a.close();
    session.setState(sessionActions.authenticated('B'));
    const b = await openUserDatabase('B', { session, factory: () => factory });
    const list = await b.repositories.worlds.listWorlds();
    expect(list.ok && list.value).toEqual([]);
    expect((await names(factory)).sort()).toEqual(['dataworld:A', 'dataworld:B']);
    b.close();
  });

  it('refuses a database written by a newer app and leaves it untouched', async () => {
    const s = setup(sessionActions.authenticated('A'));
    await new Promise<void>((resolve, reject) => {
      const req = s.factory.open('dataworld:A', SCHEMA_VERSION + 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('future', { keyPath: 'id' }).put({ id: 'keep' });
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => {
        reject(req.error ?? new Error('failed'));
      };
    });
    await expect(openUserDatabase('A', { session: s.session, factory: s.get })).rejects.toThrow(
      SchemaTooNewError,
    );
    const info = (await s.factory.databases()).find((d) => d.name === 'dataworld:A');
    expect(info?.version).toBe(SCHEMA_VERSION + 1);
  });

  it('falls back to memory only when IndexedDB is unavailable', async () => {
    const session = createSessionStore(sessionActions.authenticated('A'));
    const db = await openUserDatabase('A', {
      session,
      factory: () => undefined as unknown as IDBFactory,
    });
    expect(db.kind).toBe('memory');
    if (db.kind !== 'memory') return;
    expect(db.reason).toBe('unavailable');
    await db.repositories.worlds.createWorld(makeWorld());
    const list = await db.repositories.worlds.listWorlds();
    expect(list.ok && list.value).toHaveLength(1);
  });

  it('falls back to memory only when the open fails', async () => {
    const session = createSessionStore(sessionActions.authenticated('A'));
    const failing = {
      open: () => {
        const req = {} as IDBOpenDBRequest;
        queueMicrotask(() => {
          Object.defineProperty(req, 'error', {
            value: new DOMException('full', 'QuotaExceededError'),
          });
          req.onerror?.(new Event('error'));
        });
        return req;
      },
    } as unknown as IDBFactory;
    const db = await openUserDatabase('A', { session, factory: () => failing });
    expect(db.kind === 'memory' && db.reason).toBe('open_failed');
  });
});
