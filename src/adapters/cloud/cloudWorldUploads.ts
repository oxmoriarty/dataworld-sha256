/**
 * The steps of a world upload as separate idempotent calls (design 5.2), for the outbox runner:
 * `begin` (world.create), `uploadEntities` and `uploadRelationships` (one chunk), `complete`.
 * `createWorld` of the world repository does the same steps in one call for the online path.
 *
 * Replay safety:
 * - `begin`: the primary key is the client UUID. A duplicate is accepted when the stored row has the
 *   same owner and the same content, otherwise it is `conflict` (`already_exists`).
 * - chunks: the primary key is `(world_id, key)`. A rejected insert (nothing is written then) is
 *   followed by a read of the stored rows for those keys. Equal rows are skipped, the missing ones
 *   are inserted, a stored row with different content is `integrity` and is never overwritten.
 * - `complete`: updates only while the world is `uploading`. A world that is already complete with
 *   the same hash is accepted. The database checks the declared counts (`world_import_guard`).
 */
import type { Entity, NewWorld, Relationship } from '../../core/model/types';
import { conflict, err, integrity, notFound, ok, type Result } from '../../core/result';
import type { WorldUploads } from '../../services/sync/ports';
import {
  ENTITY_COLUMNS,
  RELATIONSHIP_COLUMNS,
  MIN_WRITE_CHUNK,
  WORLD_COLUMNS,
  insertChunks,
  sameColumns,
} from './cloudWorldRepository';
import {
  IN_CHUNK,
  WRITE_CHUNK,
  chunks,
  codeOf,
  fail,
  field,
  isUuid,
  mapped,
  rowsOf,
  send,
  type Ctx,
} from './cloudSupport';
import { entityToRow, relationshipToRow, toRows } from './mappers';

type ChildTable = 'entities' | 'relationships';

export function createWorldUploads(ctx: Ctx): WorldUploads {
  /**
   * The chunk size that works at the moment. A request refused as too large halves it (floor 25
   * rows); later chunks of this session start from the size that worked, not from 500 again.
   */
  const state = { size: WRITE_CHUNK };
  async function uploadRows(
    table: ChildTable,
    worldId: string,
    rows: readonly { readonly key: string }[],
    columns: readonly string[],
  ): Promise<Result<void>> {
    let at = 0;
    while (at < rows.length) {
      const batch = rows.slice(at, at + state.size);
      const o = await send(ctx, ctx.client.from(table).insert(batch));
      if (o.ok) {
        at += batch.length;
        continue;
      }
      if (o.classification.class === 'too_large' && state.size > MIN_WRITE_CHUNK) {
        state.size = Math.max(MIN_WRITE_CHUNK, Math.floor(state.size / 2));
        continue;
      }
      if (codeOf(o) !== '23505') return fail(o);
      // Some of these rows are stored already (a replay). Keep the equal ones, add the rest.
      const stored = new Map<string, unknown>();
      for (const keys of chunks(
        batch.map((r) => r.key),
        IN_CHUNK,
      )) {
        const read = await send(
          ctx,
          ctx.client.from(table).select('*').eq('world_id', worldId).in('key', keys),
        );
        if (!read.ok) return fail(read);
        for (const row of rowsOf(read.data)) {
          const key = field(row, 'key');
          if (typeof key === 'string') stored.set(key, row);
        }
      }
      const missing: { readonly key: string }[] = [];
      for (const row of batch) {
        const existing = stored.get(row.key);
        if (existing === undefined) missing.push(row);
        else if (!sameColumns(existing, row, columns)) return err(integrity('world', worldId));
      }
      const added = await insertChunks(ctx, table, missing, state);
      if (!added.ok) return added;
      at += batch.length;
    }
    return ok(undefined);
  }

  return {
    async begin(header) {
      const input: NewWorld = {
        id: header.id,
        name: header.name,
        ...(header.description === undefined ? {} : { description: header.description }),
        sourceLabel: header.sourceLabel,
        isSynthetic: header.isSynthetic,
        schemaVersion: 1,
        flowTypes: header.flowTypes,
        entities: [],
        relationships: [],
      };
      const prepared = mapped(() => toRows(input));
      if (!prepared.ok) return prepared;
      const row = {
        ...prepared.value.world,
        entity_count: header.entityCount,
        relationship_count: header.relationshipCount,
      };
      const created = await send(ctx, ctx.client.from('worlds').insert(row));
      if (created.ok) return ok(undefined);
      if (codeOf(created) !== '23505') return fail(created);
      const taken = err(conflict('world', 'already_exists'));
      const read = await send(
        ctx,
        ctx.client.from('worlds').select('*').eq('id', row.id).maybeSingle(),
      );
      if (!read.ok) return fail(read);
      if (read.data === null || read.data === undefined) return taken;
      if (field(read.data, 'user_id') !== ctx.userId) return taken;
      return sameColumns(read.data, row, WORLD_COLUMNS) ? ok(undefined) : taken;
    },

    async uploadEntities(worldId, entities: readonly Entity[]) {
      if (!isUuid(worldId)) return err(notFound('world', worldId));
      const rows = mapped(() => entities.map((e) => entityToRow(worldId, e)));
      if (!rows.ok) return rows;
      return uploadRows('entities', worldId, rows.value, ENTITY_COLUMNS);
    },

    async uploadRelationships(worldId, relationships: readonly Relationship[]) {
      if (!isUuid(worldId)) return err(notFound('world', worldId));
      const rows = mapped(() => relationships.map((r) => relationshipToRow(worldId, r)));
      if (!rows.ok) return rows;
      return uploadRows('relationships', worldId, rows.value, RELATIONSHIP_COLUMNS);
    },

    async complete(worldId, completion) {
      if (!isUuid(worldId)) return err(notFound('world', worldId));
      const o = await send(
        ctx,
        ctx.client
          .from('worlds')
          .update({
            import_status: 'complete',
            dataset_hash: completion.datasetHash,
            entity_count: completion.entityCount,
            relationship_count: completion.relationshipCount,
          })
          .eq('id', worldId)
          .eq('import_status', 'uploading')
          .select('id'),
      );
      if (!o.ok) {
        // world_import_guard: the stored rows do not match the declared counts.
        if (codeOf(o) === '23514') return err(integrity('world', worldId));
        return fail(o);
      }
      if (rowsOf(o.data).length > 0) return ok(undefined);
      // Nothing was updated: the world is gone, or it was completed already.
      const read = await send(
        ctx,
        ctx.client.from('worlds').select('*').eq('id', worldId).maybeSingle(),
      );
      if (!read.ok) return fail(read);
      if (read.data === null || read.data === undefined) return err(notFound('world', worldId));
      return field(read.data, 'import_status') === 'complete' &&
        field(read.data, 'dataset_hash') === completion.datasetHash
        ? ok(undefined)
        : err(integrity('world', worldId));
    },
  };
}
