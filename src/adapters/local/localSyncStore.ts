/**
 * The device side of synchronization for one open user database (design 5.1 to 5.3): the outbox,
 * the rows of upload chunks, and the cache bookkeeping that follows a push or a pull. It is the
 * only code besides the repositories that writes the cached stores.
 */
import type { IDBPDatabase } from 'idb';
import type { Entity, Relationship, StoredLayout, WorldSummary } from '../../core/model/types';
import type { DiscardItem, LocalSyncStore } from '../../services/sync/ports';
import { toItem, type ItemRecord } from './localRepositories';
import { createLocalCache } from './localCache';
import { createOutboxStore } from './outbox';
import { STORE, type LocalMeta } from './schema';

const CLEAN: LocalMeta = { dirty: false, location: 'cache' };

/** Rows `[index * size, (index + 1) * size)` of one world's rows in key order. */
async function readChunk<T extends Entity | Relationship>(
  db: IDBPDatabase,
  store: 'entities' | 'relationships',
  worldId: string,
  index: number,
  size: number,
): Promise<readonly T[]> {
  const tx = db.transaction(store, 'readonly');
  // Array keys sort after strings, so `[worldId, []]` closes the range of this world's keys.
  const range = IDBKeyRange.bound([worldId], [worldId, []]);
  const out: T[] = [];
  let cursor = await tx.store.openCursor(range);
  if (cursor && index * size > 0) cursor = await cursor.advance(index * size);
  while (cursor && out.length < size) {
    out.push(toItem(cursor.value as ItemRecord<T>));
    cursor = await cursor.continue();
  }
  await tx.done;
  return out;
}

type Rec = Record<string, unknown>;

/** Deletes an event with its transactions and checks. */
async function removeEventRows(db: IDBPDatabase, id: string): Promise<void> {
  const tx = db.transaction([STORE.events, STORE.transactions, STORE.verifications], 'readwrite');
  await tx.objectStore(STORE.events).delete(id);
  for (const name of [STORE.transactions, STORE.verifications] as const) {
    const store = tx.objectStore(name);
    for (const key of await store.index('byEvent').getAllKeys(id)) await store.delete(key);
  }
  await tx.done;
}

/** Deletes a scenario with its results and the reports built on them. */
async function removeScenarioTree(db: IDBPDatabase, id: string): Promise<void> {
  const tx = db.transaction([STORE.scenarios, STORE.scenarioResults, STORE.reports], 'readwrite');
  const scenario = (await tx.objectStore(STORE.scenarios).get(id)) as Rec | undefined;
  if (scenario) {
    const worldId = scenario.worldId as string;
    const results = (await tx
      .objectStore(STORE.scenarioResults)
      .index('byWorld')
      .getAll(worldId)) as Rec[];
    const reports = (await tx.objectStore(STORE.reports).index('byWorld').getAll(worldId)) as Rec[];
    for (const r of results.filter((x) => x.scenarioId === id)) {
      for (const rep of reports.filter((x) => x.scenarioResultId === r.id)) {
        await tx.objectStore(STORE.reports).delete(rep.id as string);
      }
      await tx.objectStore(STORE.scenarioResults).delete(r.id as string);
    }
    await tx.objectStore(STORE.scenarios).delete(id);
  }
  await tx.done;
}

/** Marks one record as the cloud's, or deletes it. A missing record is skipped. */
async function settleRecord(
  db: IDBPDatabase,
  store: 'worlds' | 'layouts' | 'transactions' | 'scenarioResults' | 'reports' | 'verifications',
  key: string,
  remove: boolean,
  revert?: (rec: Rec) => Rec,
): Promise<void> {
  const tx = db.transaction(store, 'readwrite');
  const rec = (await tx.store.get(key)) as Rec | undefined;
  if (rec) {
    if (remove) await tx.store.delete(key);
    else await tx.store.put({ ...(revert ? revert(rec) : rec), ...CLEAN });
  }
  await tx.done;
}

export function createLocalSyncStore(db: IDBPDatabase): LocalSyncStore {
  const cache = createLocalCache(db);

  async function discardOne(item: DiscardItem): Promise<void> {
    const at = item.subject.indexOf(':');
    const kind = item.subject.slice(0, at);
    const id = item.subject.slice(at + 1);
    switch (kind) {
      case 'world': {
        const rec = (await db.get(STORE.worlds, id)) as Rec | undefined;
        // A world the cloud confirmed is never removed by a discard, only reverted.
        if (item.remove && rec?.location === 'draft') await cache.removeWorld(id);
        else await settleRecord(db, 'worlds', id, false);
        return;
      }
      case 'layout':
        await settleRecord(db, 'layouts', id, false);
        return;
      case 'scenario': {
        if (item.remove) await removeScenarioTree(db, id);
        else {
          const tx = db.transaction(STORE.scenarios, 'readwrite');
          const rec = (await tx.store.get(id)) as Rec | undefined;
          if (rec) await tx.store.put({ ...rec, ...CLEAN });
          await tx.done;
        }
        return;
      }
      case 'result':
        await settleRecord(db, 'scenarioResults', id, true);
        return;
      case 'report':
        await settleRecord(db, 'reports', id, true);
        return;
      case 'event':
        if (item.remove) await removeEventRows(db, id);
        else {
          const tx = db.transaction(STORE.events, 'readwrite');
          const rec = (await tx.store.get(id)) as Rec | undefined;
          if (rec) await tx.store.put({ ...rec, ...CLEAN });
          await tx.done;
        }
        return;
      case 'tx':
        // A receipt moves only from pending to terminal: the cloud still has `pending`.
        await settleRecord(db, 'transactions', id, item.remove, (rec) => {
          const rest = { ...rec };
          Reflect.deleteProperty(rest, 'blockNumber');
          return { ...rest, receipt: 'pending' };
        });
        return;
      case 'verification':
        await settleRecord(db, 'verifications', id, true);
        return;
      default:
        return;
    }
  }

  return {
    outbox: createOutboxStore(db),
    cache,

    async discardLocal(items) {
      for (const item of items) await discardOne(item);
    },

    async rebaseLocal(subject, revision) {
      const at = subject.indexOf(':');
      const kind = subject.slice(0, at);
      const id = subject.slice(at + 1);
      const store = kind === 'world' ? STORE.worlds : kind === 'scenario' ? STORE.scenarios : null;
      if (store === null) return;
      const tx = db.transaction(store, 'readwrite');
      const rec = (await tx.store.get(id)) as Rec | undefined;
      if (rec) await tx.store.put({ ...rec, revision });
      await tx.done;
    },

    readEntityChunk: (worldId, index, size) =>
      readChunk<Entity>(db, STORE.entities, worldId, index, size),
    readRelationshipChunk: (worldId, index, size) =>
      readChunk<Relationship>(db, STORE.relationships, worldId, index, size),

    async markWorldUploaded(worldId) {
      const tx = db.transaction([STORE.worlds, STORE.entities, STORE.relationships], 'readwrite');
      const world = (await tx.objectStore(STORE.worlds).get(worldId)) as
        Record<string, unknown> | undefined;
      if (world) {
        await tx.objectStore(STORE.worlds).put({ ...world, ...CLEAN });
        for (const name of [STORE.entities, STORE.relationships] as const) {
          const store = tx.objectStore(name);
          let cursor = await store.index('byWorld').openCursor(worldId);
          while (cursor) {
            await cursor.update({ ...(cursor.value as Record<string, unknown>), ...CLEAN });
            cursor = await cursor.continue();
          }
        }
      }
      await tx.done;
    },

    async markSynced(store, id, revision) {
      const tx = db.transaction(STORE[store], 'readwrite');
      const record = (await tx.store.get(id)) as Record<string, unknown> | undefined;
      if (record && (revision === undefined || record.revision === revision)) {
        await tx.store.put({ ...record, ...CLEAN });
      }
      await tx.done;
    },

    async settleLayout(layout: StoredLayout, hasMorePending: boolean) {
      if (hasMorePending) return;
      const tx = db.transaction(STORE.layouts, 'readwrite');
      // The layout of a world that is gone from the device is not brought back.
      if ((await tx.store.get(layout.worldId)) !== undefined) {
        await tx.store.put({ ...layout, ...CLEAN });
      }
      await tx.done;
    },

    async applyWorldSummary(summary: WorldSummary) {
      const tx = db.transaction(STORE.worlds, 'readwrite');
      const world = (await tx.store.get(summary.id)) as Record<string, unknown> | undefined;
      if (world) {
        // Newer local edits (a higher revision) keep their own fields. The server's creation
        // time is taken either way.
        const settled = world.revision === summary.revision;
        // A cleared description is absent from the summary, so the old one is dropped first.
        const settledRecord: Record<string, unknown> = { ...world, ...summary, ...CLEAN };
        if (summary.description === undefined) Reflect.deleteProperty(settledRecord, 'description');
        await tx.store.put(settled ? settledRecord : { ...world, createdAt: summary.createdAt });
      }
      await tx.done;
    },
  };
}
