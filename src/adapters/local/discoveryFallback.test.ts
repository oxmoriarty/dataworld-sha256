// idb needs the IDB constructors as globals. Each test still injects its own IDBFactory.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createSessionStore, sessionActions } from '../../state/session';
import { makeWorld } from '../../testing/repository-contract';
import { createGuardedIndexedDb, IndexedDbAccessError } from '../storage/guardedIndexedDb';
import { createLocalDataOwner } from './localDataOwner';
import { SCHEMA_VERSION } from './schema';

/**
 * Finding 1 (P17.4 follow-up): `indexedDB.databases()` is missing in older browsers. The user's own
 * database is then found by a probe that must never create anything. Finding 2: a delete that
 * another tab blocks stays queued and must not be re-blocked or re-created from this tab.
 *
 * `listNames` keeps a working `databases()` for the assertions, while the factory under test can
 * have it removed (a simulated older browser).
 */
function browser(options: { databases: boolean }) {
  const factory = new IDBFactory();
  const list = factory.databases.bind(factory);
  const opened: string[] = [];
  const open = factory.open.bind(factory);
  factory.open = (name: string, version?: number) => {
    opened.push(name);
    return open(name, version);
  };
  if (!options.databases) (factory as unknown as { databases?: unknown }).databases = undefined;
  const page = (userId: string) => {
    const session = createSessionStore(sessionActions.authenticated(userId));
    const owner = createLocalDataOwner({ session, factory: () => factory, isOnline: () => true });
    return { owner, session, repositories: owner.repositoriesFor(userId) };
  };
  const names = async () => (await list()).map((d) => d.name);
  const info = async () => list();
  /** Creates a database outside the app, as another version of the app or another tool would. */
  const rawCreate = (name: string, version: number) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = open(name, version);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('x');
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('raw open failed'));
      };
    });
  return { factory, opened, page, names, info, rawCreate };
}

describe('own-database probe in the guarded opener', () => {
  it('is refused without a session and touches nothing', async () => {
    const b = browser({ databases: false });
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.unauthenticated()),
      () => b.factory,
    );
    await expect(idb.ownDatabaseExists()).rejects.toBeInstanceOf(IndexedDbAccessError);
    expect(idb.canListDatabases()).toBe(false);
    expect(b.opened).toEqual([]);
  });

  it('reports a missing database as absent and does not create it', async () => {
    const b = browser({ databases: false });
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('A')),
      () => b.factory,
    );
    expect(idb.canListDatabases()).toBe(false);
    await expect(idb.ownDatabaseExists()).resolves.toBe(false);
    expect(b.opened).toEqual(['dataworld:A']);
    expect(await b.names()).toEqual([]);
  });

  it('finds an existing database and leaves it as it was', async () => {
    const b = browser({ databases: false });
    (await b.rawCreate('dataworld:A', 3)).close();
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('A')),
      () => b.factory,
    );
    await expect(idb.ownDatabaseExists()).resolves.toBe(true);
    expect(await b.info()).toEqual([{ name: 'dataworld:A', version: 3 }]);
  });

  it('looks only at the signed-in user, never at another user or an unrelated database', async () => {
    const b = browser({ databases: false });
    (await b.rawCreate('dataworld:B', 1)).close();
    (await b.rawCreate('some-other-app', 1)).close();
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('A')),
      () => b.factory,
    );
    await expect(idb.ownDatabaseExists()).resolves.toBe(false);
    expect(b.opened).toEqual(['dataworld:A']);
    expect((await b.names()).sort()).toEqual(['dataworld:B', 'some-other-app']);
  });

  it('is the browser database list that is used when it exists', () => {
    const b = browser({ databases: true });
    const idb = createGuardedIndexedDb(
      createSessionStore(sessionActions.authenticated('A')),
      () => b.factory,
    );
    expect(idb.canListDatabases()).toBe(true);
  });
});

describe('discovery in a browser without indexedDB.databases() (simulated)', () => {
  it('recovers the current user draft after a reload and shows it', async () => {
    const b = browser({ databases: false });
    const first = b.page('A');
    expect((await first.repositories?.worlds.createWorld(makeWorld()))?.ok).toBe(true);
    // A reload: a new owner on the same browser storage.
    const second = b.page('A');
    const listed = await second.repositories?.worlds.listWorlds();
    expect(listed?.ok && listed.value.length).toBe(1);
    expect(await second.owner.isPersistent('A')).toBe(true);
    expect(await second.owner.inspect('A')).toMatchObject({ exists: true, pendingOperations: 0 });
  });

  it('creates no database by reading, inspecting or checking persistence', async () => {
    const b = browser({ databases: false });
    const page = b.page('A');
    const listed = await page.repositories?.worlds.listWorlds();
    expect(listed?.ok && listed.value).toEqual([]);
    expect(await page.owner.inspect('A')).toEqual({
      exists: false,
      pendingOperations: 0,
      cloudUnreachable: false,
    });
    expect(await page.owner.isPersistent('A')).toBe(false);
    expect(await page.owner.loadImportDraft('A')).toBeNull();
    await page.owner.clearImportDraft('A');
    expect(await b.names()).toEqual([]);
    expect(await b.info()).toEqual([]);
    // Only the user's own name was ever opened, and only by the probe.
    expect([...new Set(b.opened)]).toEqual(['dataworld:A']);
  });

  it('never opens another user database or an unrelated one', async () => {
    const b = browser({ databases: false });
    const other = b.page('B');
    await other.repositories?.worlds.createWorld(makeWorld());
    (await b.rawCreate('some-other-app', 1)).close();
    b.opened.length = 0;
    const page = b.page('A');
    expect((await page.repositories?.worlds.listWorlds())?.ok).toBe(true);
    expect(await page.owner.inspect('A')).toMatchObject({ exists: false });
    expect(b.opened.every((name) => name === 'dataworld:A')).toBe(true);
    expect((await b.names()).sort()).toEqual(['dataworld:B', 'some-other-app']);
  });

  it('still refuses a database written by a newer app and does not change it', async () => {
    const b = browser({ databases: false });
    (await b.rawCreate('dataworld:A', SCHEMA_VERSION + 4)).close();
    const page = b.page('A');
    // Found by the probe (it opens without a version), then refused when the app opens it.
    expect(await page.owner.isPersistent('A')).toBe(false);
    expect((await page.repositories?.worlds.createWorld(makeWorld()))?.ok).toBe(false);
    await expect(page.owner.open('A')).rejects.toMatchObject({ name: 'SchemaTooNewError' });
    expect(await b.info()).toEqual([{ name: 'dataworld:A', version: SCHEMA_VERSION + 4 }]);
  });

  it('says other accounts cannot be listed, and finds no foreign data silently', async () => {
    const b = browser({ databases: false });
    (await b.rawCreate('dataworld:B', 1)).close();
    const page = b.page('A');
    expect(await page.owner.canListOtherAccounts('A')).toBe(false);
    expect(await page.owner.hasForeignData('A')).toBe(false);
    expect(await page.owner.deleteForeignData('A')).toEqual({ ok: false, reason: 'failed' });
    expect(await b.names()).toEqual(['dataworld:B']);
  });

  it('purges only the own database, found without a list', async () => {
    const b = browser({ databases: false });
    await b.page('B').repositories?.worlds.createWorld(makeWorld());
    const page = b.page('A');
    await page.repositories?.worlds.createWorld(makeWorld());
    expect(await page.owner.purge('A')).toEqual({ ok: true });
    expect(await b.names()).toEqual(['dataworld:B']);
  });

  it('with a working databases() the owner can list other accounts', async () => {
    const b = browser({ databases: true });
    const page = b.page('A');
    expect(await page.owner.canListOtherAccounts('A')).toBe(true);
  });

  it('a databases() that exists but rejects is not "cannot list", and reports no foreign data', async () => {
    const b = browser({ databases: true });
    const page = b.page('A');
    (b.factory as unknown as { databases: () => Promise<never> }).databases = () =>
      Promise.reject(new Error('transient'));
    expect(await page.owner.canListOtherAccounts('A')).toBe(true);
    expect(await page.owner.hasForeignData('A')).toBe(false);
  });
});

describe('a delete blocked by another connection', () => {
  async function blockedSetup() {
    const b = browser({ databases: true });
    const page = b.page('A');
    await page.repositories?.worlds.createWorld(makeWorld());
    // A connection that does not close when asked (what a stuck holder looks like).
    const holder = await b.rawCreate('dataworld:A', 1);
    return { b, page, holder };
  }

  it('reports blocked with a completion that finishes once the holder closes', async () => {
    const { b, page, holder } = await blockedSetup();
    const result = await page.owner.purge('A');
    expect(result).toMatchObject({ ok: false, reason: 'blocked' });
    // Not gone yet, and not reported as gone.
    expect(await b.names()).toEqual(['dataworld:A']);
    let settled = false;
    const done = (result.ok ? Promise.resolve({ ok: true }) : result.completion)?.then((final) => {
      settled = true;
      return final;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    holder.close();
    expect(await done).toEqual({ ok: true });
    expect(await b.names()).toEqual([]);
  });

  it('opens and writes nothing for that user while the delete is queued, so it is not re-created', async () => {
    const { b, page, holder } = await blockedSetup();
    const result = await page.owner.purge('A');
    expect(result.ok).toBe(false);
    await expect(page.owner.open('A')).rejects.toThrow();
    expect((await page.repositories?.worlds.listWorlds())?.ok).toBe(true);
    expect((await page.repositories?.worlds.createWorld(makeWorld({ id: 'w2' })))?.ok).toBe(false);
    expect(await page.owner.saveImportDraft('A', { x: 1 })).toBe(false);
    expect(await page.owner.inspect('A')).toMatchObject({ exists: false });
    // A second click joins the queued delete instead of queueing another.
    const again = await page.owner.purge('A');
    expect(again).toMatchObject({ ok: false, reason: 'blocked' });
    holder.close();
    if (!result.ok) await result.completion;
    expect(await b.names()).toEqual([]);
    // After it ends the user can save again and gets a fresh database.
    expect((await page.repositories?.worlds.createWorld(makeWorld()))?.ok).toBe(true);
    expect(await b.names()).toEqual(['dataworld:A']);
  });

  it('a second app tab closes on versionchange, so it never blocks, and reopens on next use', async () => {
    const b = browser({ databases: true });
    const tabA = b.page('A');
    const tabB = b.page('A');
    await tabB.repositories?.worlds.createWorld(makeWorld());
    await tabB.owner.open('A');
    expect(await tabA.owner.purge('A')).toEqual({ ok: true });
    expect(await b.names()).toEqual([]);
    // Tab B was closed by the browser. Its next write opens a fresh database instead of failing.
    expect((await tabB.repositories?.worlds.createWorld(makeWorld({ id: 'w3' })))?.ok).toBe(true);
    expect(await b.names()).toEqual(['dataworld:A']);
  });
});
