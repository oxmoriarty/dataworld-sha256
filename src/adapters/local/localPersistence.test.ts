// idb needs the IDB constructors as globals. Each test still injects its own IDBFactory.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { commitImport, type ImportRequest } from '../../services/importer/commitImport';
import { createPersistentStores } from '../../state/protectedStores';
import { createSessionStore, sessionActions } from '../../state/session';
import { makeScenario, makeWorld } from '../../testing/repository-contract';
import { createInMemoryRepositories } from '../memory/memoryRepositories';
import { createLazyRepositories } from './lazyRepositories';
import { createLocalDataOwner } from './localDataOwner';
import { userDatabaseName } from './schema';

/** One browser: a database factory that outlives owners, so a new owner is a reload. */
function browser() {
  const factory = new IDBFactory();
  const opened: string[] = [];
  const open = factory.open.bind(factory);
  factory.open = (name: string, version?: number) => {
    opened.push(name);
    return open(name, version);
  };
  const page = (userId: string) => {
    const session = createSessionStore(sessionActions.authenticated(userId));
    const owner = createLocalDataOwner({ session, factory: () => factory, isOnline: () => true });
    return { owner, session, repositories: owner.repositoriesFor(userId) };
  };
  return { factory, opened, page };
}

const names = async (f: IDBFactory) => (await f.databases()).map((d) => d.name);

const request: ImportRequest = {
  mode: 'B',
  edges: {
    table: {
      headers: ['s', 'd'],
      rows: [{ row: 2, cells: ['a', 'b'] }],
    },
    mapping: {
      source: 0,
      destination: 1,
      sourceType: null,
      destinationType: null,
      sourceName: null,
      destinationName: null,
      type: null,
      id: null,
      attributes: [],
    },
  },
  options: { skipInvalid: false },
  metadata: {
    id: 'w1',
    name: 'Imported',
    sourceLabel: 'CSV import',
    isSynthetic: false,
    flowTypes: ['goods'],
  },
};

describe('lazy repositories', () => {
  it('classify every repository method as a read or a write', () => {
    const lazy = createLazyRepositories(() => Promise.resolve(null));
    const memory = createInMemoryRepositories();
    for (const key of ['worlds', 'scenarios', 'layouts', 'provenance'] as const) {
      expect(Object.keys(lazy[key]).sort()).toEqual(Object.keys(memory[key]).sort());
    }
  });

  it('reads create no database and answer as an empty store', async () => {
    const b = browser();
    const { repositories } = b.page('A');
    if (!repositories) throw new Error('expected repositories');
    const list = await repositories.worlds.listWorlds();
    expect(list.ok && list.value).toEqual([]);
    const one = await repositories.worlds.getWorld('w1');
    expect(!one.ok && one.error.kind).toBe('not_found');
    const scenarios = await repositories.scenarios.listScenarios('w1');
    expect(!scenarios.ok && scenarios.error.kind).toBe('not_found');
    expect(b.opened).toEqual([]);
    expect(await names(b.factory)).toEqual([]);
  });

  it('answers unavailable instead of throwing once the session no longer belongs to the user', async () => {
    const b = browser();
    const { repositories, session } = b.page('A');
    if (!repositories) throw new Error('expected repositories');
    session.setState(sessionActions.unauthenticated());
    const created = await repositories.worlds.createWorld(makeWorld());
    expect(!created.ok && created.error.kind).toBe('unavailable');
    expect(await names(b.factory)).toEqual([]);
  });
});

describe('local drafts', () => {
  it('saves the world created by an import commit as a local draft and keeps it after a reload', async () => {
    const b = browser();
    const first = b.page('A');
    if (!first.repositories) throw new Error('expected repositories');
    const committed = await commitImport(first.repositories.worlds, request);
    expect(committed.ok).toBe(true);
    expect(await names(b.factory)).toEqual([userDatabaseName('A')]);
    expect(await first.owner.isPersistent('A')).toBe(true);
    const db = await first.owner.open('A');
    if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
    expect(await db.db.get('worlds', 'w1')).toMatchObject({ dirty: true, location: 'draft' });

    const second = b.page('A');
    const list = await second.repositories?.worlds.listWorlds();
    expect(list?.ok && list.value.map((w) => w.name)).toEqual(['Imported']);
    const got = await second.repositories?.worlds.getWorld('w1');
    expect(got?.ok && got.value.entities).toHaveLength(2);
  });

  it('keeps layouts and scenarios across a reload', async () => {
    const b = browser();
    const first = b.page('A');
    const repos = first.repositories;
    if (!repos) throw new Error('expected repositories');
    await repos.worlds.createWorld(makeWorld());
    const moved = await repos.layouts.applyLayout('world-1', { a: [10, 20] }, 0);
    expect(moved.ok && moved.value.revision).toBe(1);
    await repos.scenarios.createScenario(makeScenario());

    const second = b.page('A');
    const layout = await second.repositories?.layouts.getLayout('world-1');
    expect(layout?.ok && layout.value.positions).toEqual({ a: [10, 20] });
    const reset = await second.repositories?.layouts.resetLayout('world-1', 1);
    expect(reset?.ok && reset.value.positions).toEqual({});
    const third = b.page('A');
    const after = await third.repositories?.layouts.getLayout('world-1');
    expect(after?.ok && after.value.positions).toEqual({});
    const scenarios = await third.repositories?.scenarios.listScenarios('world-1');
    expect(scenarios?.ok && scenarios.value).toHaveLength(1);
  });

  it('never shows one user the drafts of another', async () => {
    const b = browser();
    const a = b.page('A');
    await a.repositories?.worlds.createWorld(makeWorld());
    const other = b.page('B');
    const list = await other.repositories?.worlds.listWorlds();
    expect(list?.ok && list.value).toEqual([]);
    expect(await names(b.factory)).toEqual([userDatabaseName('A')]);
  });
});

describe('import in progress', () => {
  const draft = { version: 1, mode: 'A', name: 'x', slots: {} };

  it('is saved, restored after a reload and cleared', async () => {
    const b = browser();
    const first = b.page('A');
    expect(await first.owner.saveImportDraft('A', draft)).toBe(true);

    const second = b.page('A');
    expect(await second.owner.loadImportDraft('A')).toEqual(draft);
    await second.owner.clearImportDraft('A');
    expect(await second.owner.loadImportDraft('A')).toBeNull();
  });

  it('replaces the earlier draft', async () => {
    const b = browser();
    const { owner } = b.page('A');
    await owner.saveImportDraft('A', { n: 1 });
    await owner.saveImportDraft('A', { n: 2 });
    expect(await owner.loadImportDraft('A')).toEqual({ n: 2 });
  });

  it('is neither read nor cleared before a database exists, and creates none', async () => {
    const b = browser();
    const { owner } = b.page('A');
    expect(await owner.loadImportDraft('A')).toBeNull();
    await owner.clearImportDraft('A');
    expect(await owner.isPersistent('A')).toBe(false);
    expect(b.opened).toEqual([]);
  });

  it('is private to the user and is removed with the database', async () => {
    const b = browser();
    const a = b.page('A');
    await a.owner.saveImportDraft('A', draft);
    const other = b.page('B');
    expect(await other.owner.loadImportDraft('B')).toBeNull();
    // A user cannot read another user's draft even by asking for that id.
    expect(await other.owner.loadImportDraft('A')).toBeNull();
    expect(await other.owner.saveImportDraft('A', { stolen: true })).toBe(false);
    expect(await a.owner.loadImportDraft('A')).toEqual(draft);

    expect(await a.owner.purge('A')).toEqual({ ok: true });
    expect(await a.owner.loadImportDraft('A')).toBeNull();
  });
});

describe('stores of a signed-in user', () => {
  it('list the drafts stored on this device as local drafts after a reload', async () => {
    const b = browser();
    const first = b.page('A');
    await first.repositories?.worlds.createWorld(makeWorld());

    const reloaded = b.page('A');
    const stores = createPersistentStores('A', reloaded.owner);
    await vi.waitFor(() => {
      expect(stores.world.getState().worlds).toHaveLength(1);
    });
    const [item] = stores.world.getState().worlds;
    expect(item?.location).toBe('local-draft');
    expect(stores.world.getState().activeWorldId).toBeNull();
  });

  it('create no database for a session alone', async () => {
    const b = browser();
    const { owner } = b.page('A');
    const stores = createPersistentStores('A', owner);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stores.world.getState().worlds).toEqual([]);
    expect(b.opened).toEqual([]);
    expect(await names(b.factory)).toEqual([]);
  });
});
