/**
 * The device side of synchronization for one open user database (design 5.1 to 5.3): the outbox,
 * the rows of upload chunks, and the cache bookkeeping that follows a push or a pull. It is the
 * only code besides the repositories that writes the cached stores.
 */
import type { IDBPDatabase } from 'idb';
import type { Entity, Relationship, StoredLayout, WorldSummary } from '../../core/model/types';
import type { LocalSyncStore } from '../../services/sync/ports';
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

export function createLocalSyncStore(db: IDBPDatabase): LocalSyncStore {
  return {
    outbox: createOutboxStore(db),
    cache: createLocalCache(db),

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
