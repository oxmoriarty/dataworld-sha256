// idb needs the IDB constructors as globals. Each test still injects its own IDBFactory.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { unavailable } from '../../core/result';
import { createProtectedStores } from '../../state/protectedStores';
import { createSessionStore, sessionActions } from '../../state/session';
import { makeWorld } from '../../testing/repository-contract';
import { createLocalDataOwner } from './localDataOwner';
import { SCHEMA_VERSION } from './schema';

/**
 * P17.4 follow-up 2. A tab that has the user's database open is told when another tab deletes it
 * (`versionchange` with `newVersion` null), and only then. Two owners on one factory are two tabs.
 */
function browser() {
  const factory = new IDBFactory();
  const tab = (userId: string) => {
    const session = createSessionStore(sessionActions.authenticated(userId));
    const owner = createLocalDataOwner({ session, factory: () => factory, isOnline: () => true });
    owner.start();
    const cleared = vi.fn<(id: string) => void>();
    owner.onClearedElsewhere(cleared);
    return { owner, session, cleared, repositories: owner.repositoriesFor(userId) };
  };
  const names = async () => (await factory.databases()).map((d) => d.name);
  const upgrade = (name: string) =>
    new Promise<void>((resolve, reject) => {
      const request = factory.open(name, SCHEMA_VERSION + 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('extra');
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => {
        reject(request.error ?? new Error('upgrade failed'));
      };
    });
  return { factory, tab, names, upgrade };
}

describe('deletion by another tab', () => {
  it('reports a deletion to the other tab of the same user, not to the tab that deleted', async () => {
    const b = browser();
    const tabA = b.tab('A');
    const tabB = b.tab('A');
    await tabB.repositories?.worlds.createWorld(makeWorld());
    await tabB.owner.open('A');
    await tabA.owner.open('A');

    expect(await tabA.owner.purge('A')).toEqual({ ok: true });
    expect(tabB.cleared).toHaveBeenCalledTimes(1);
    expect(tabB.cleared).toHaveBeenCalledWith('A');
    expect(tabA.cleared).not.toHaveBeenCalled();
    expect(await b.names()).toEqual([]);
  });

  it('reports it once, and a later write reopens a fresh database without a second report', async () => {
    const b = browser();
    const tabA = b.tab('A');
    const tabB = b.tab('A');
    await tabB.owner.open('A');
    await tabA.owner.purge('A');
    expect(tabB.cleared).toHaveBeenCalledTimes(1);
    await tabB.owner.open('A');
    expect(tabB.cleared).toHaveBeenCalledTimes(1);
  });

  it('does not report a schema upgrade by another tab, and still closes and reopens', async () => {
    const b = browser();
    const tabB = b.tab('A');
    await tabB.repositories?.worlds.createWorld(makeWorld());
    await b.upgrade('dataworld:A');
    expect(tabB.cleared).not.toHaveBeenCalled();
    // The handle was closed by the browser: the next open is a fresh one, and the upgrade is kept.
    const again = await tabB.owner.open('A').catch((e: unknown) => e);
    expect(again).toBeInstanceOf(Error); // the database is now newer than this app: left untouched
    expect(tabB.cleared).not.toHaveBeenCalled();
  });

  it("never reports another user's deletion to this user's tab", async () => {
    const b = browser();
    const tabA = b.tab('A');
    const tabB = b.tab('B');
    await tabA.owner.open('A');
    await tabB.owner.open('B');
    expect(await tabB.owner.purge('B')).toEqual({ ok: true });
    expect(tabA.cleared).not.toHaveBeenCalled();
    expect(await b.names()).toEqual(['dataworld:A']);
  });

  it('does not report after the session moved on (sign-out takes precedence)', async () => {
    const b = browser();
    const tabA = b.tab('A');
    const tabB = b.tab('A');
    await tabB.owner.open('A');
    tabB.session.setState(sessionActions.unauthenticated());
    await tabA.owner.open('A');
    await tabA.owner.purge('A');
    expect(tabB.cleared).not.toHaveBeenCalled();
  });

  it('a tab that has not opened the database has nothing to report', async () => {
    const b = browser();
    const tabA = b.tab('A');
    const tabB = b.tab('A');
    await tabA.owner.open('A');
    await tabA.owner.purge('A');
    expect(tabB.cleared).not.toHaveBeenCalled();
  });
});

describe('writes queued before a bundle was destroyed', () => {
  it('a layout save that runs after the reset fails cleanly and creates no database', async () => {
    const b = browser();
    const tabA = b.tab('A');
    const tabB = b.tab('A');
    await tabB.repositories?.worlds.createWorld(makeWorld());
    await tabA.owner.open('A');
    const oldRepositories = tabB.repositories;
    const stores = createProtectedStores('A', oldRepositories ?? undefined, () => {
      if (oldRepositories) tabB.owner.releaseRepositories(oldRepositories);
    });

    // Queued behind a slow earlier save, as in the explorer's sequential layout queue.
    let release: () => void = () => undefined;
    let queue: Promise<unknown> = new Promise<void>((resolve) => {
      release = resolve;
    });
    const results: unknown[] = [];
    queue = queue.then(async () => {
      results.push(await stores.repositories.layouts.applyLayout('w1', { n: [1, 2] }, 0));
      results.push(await stores.repositories.layouts.resetLayout('w1', 0));
    });

    await tabA.owner.purge('A'); // tab B resets its bundle
    stores.destroy();
    release();
    await queue;

    expect(results).toEqual([
      { ok: false, error: { kind: 'unavailable', message: unavailable().message } },
      { ok: false, error: { kind: 'unavailable', message: unavailable().message } },
    ]);
    expect(await stores.repositories.worlds.listWorlds()).toEqual({ ok: true, value: [] });
    expect(await b.names()).toEqual([]);
  });

  it('a new bundle gets fresh repositories whose first write creates the database', async () => {
    const b = browser();
    const tab = b.tab('A');
    const first = tab.owner.repositoriesFor('A');
    const second = tab.owner.repositoriesFor('A');
    if (!first || !second) throw new Error('no repositories');
    tab.owner.releaseRepositories(first);
    expect(await first.worlds.createWorld(makeWorld())).toMatchObject({ ok: false });
    expect(await b.names()).toEqual([]);
    expect(await second.worlds.createWorld(makeWorld())).toMatchObject({ ok: true });
    expect(await b.names()).toEqual(['dataworld:A']);
  });
});
