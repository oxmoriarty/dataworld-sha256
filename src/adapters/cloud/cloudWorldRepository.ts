/**
 * `WorldRepository` over the narrow cloud client (design 4.2, 5.2, R-14.4).
 *
 * SKELETON. `createWorld` writes the `uploading` world, its entities and relationships in fixed
 * chunks, then completes the import with the declared counts and the dataset hash. It has no
 * resume, no adaptive halving and no request-size handling: P16.7 replaces it with the resumable
 * upload. If a step fails, the half-written world is left in place: it stays `uploading` at
 * revision 1, reads hide it, and a retry with the same id gets `already_exists`. P16.7 resumes
 * such a world or cleans it up. The exception is a completion update that committed on the server
 * while its response was lost: the caller still gets an error, but the world is then `complete`
 * (revision 1) and visible to reads.
 *
 * Entities and relationships come back ordered by key (code-unit order, sorted here because the
 * database collation differs). Their original import order is not stored in the schema.
 */
import { computeDatasetHash } from '../../core/events';
import type { NewWorld, World, WorldSummary } from '../../core/model/types';
import { validateNewWorld, validateWorldMetadataPatch } from '../../core/model/validate';
import { conflict, err, notFound, ok, validation, type Result } from '../../core/result';
import type { WorldRepository } from '../../services/repositories';
import {
  WRITE_CHUNK,
  byCodeUnit,
  chunks,
  codeOf,
  fail,
  fetchAll,
  field,
  isUuid,
  mapped,
  rowsOf,
  send,
  type Ctx,
} from './cloudSupport';
import { fromRows, toRows, worldPatchToRow, worldSummaryFromRow } from './mappers';

const byKey = (a: unknown, b: unknown): number => {
  const x = field(a, 'key');
  const y = field(b, 'key');
  return typeof x === 'string' && typeof y === 'string' ? byCodeUnit(x, y) : 0;
};

export function createWorldRepository(ctx: Ctx): WorldRepository {
  const worlds = () => ctx.client.from('worlds');

  async function worldRow(id: string): Promise<Result<unknown>> {
    const o = await send(
      ctx,
      worlds().select('*').eq('id', id).eq('import_status', 'complete').maybeSingle(),
    );
    if (!o.ok) return fail(o);
    return o.data === null || o.data === undefined ? err(notFound('world', id)) : ok(o.data);
  }

  async function children(table: 'entities' | 'relationships', id: string) {
    const rows = await fetchAll(ctx, (from, to) =>
      ctx.client.from(table).select('*').eq('world_id', id).order('key').range(from, to),
    );
    return rows.ok ? ok([...rows.value].sort(byKey)) : rows;
  }

  async function getWorld(id: string): Promise<Result<World>> {
    if (!isUuid(id)) return err(notFound('world', id));
    const row = await worldRow(id);
    if (!row.ok) return row;
    const entities = await children('entities', id);
    if (!entities.ok) return entities;
    const relationships = await children('relationships', id);
    if (!relationships.ok) return relationships;
    return mapped(
      () =>
        fromRows(
          { world: row.value, entities: entities.value, relationships: relationships.value },
          { userId: ctx.userId },
        ),
      id,
    );
  }

  return {
    async createWorld(input) {
      const v = validateNewWorld(input);
      if (!v.ok) return v;
      const hash = computeDatasetHash(v.value, ctx.keccak256);
      if (!hash.ok) return hash;
      if (v.value.datasetHash !== undefined && v.value.datasetHash !== hash.value) {
        return err(validation([{ field: 'datasetHash', issue: 'mismatch' }]));
      }
      // `revision` and `createdAt` are server-assigned (NewWorld has neither). Dropping any that a
      // caller smuggled in keeps the first revision at exactly 1, as in every other adapter.
      const fresh: Record<string, unknown> = { ...v.value };
      delete fresh.revision;
      delete fresh.createdAt;
      const prepared = mapped(() => toRows({ ...(fresh as NewWorld), datasetHash: hash.value }));
      if (!prepared.ok) return prepared;
      const rows = prepared.value;
      const id = rows.world.id;

      // Partial create: from here on a failure leaves the world as it is. Its import_status stays
      // 'uploading', which getWorld and listWorlds never return. This skeleton never deletes an
      // uploading world; P16.7's resumable upload resumes it or cleans it up explicitly (design
      // 5.5), because a failed completion may still have committed on the server.
      const created = await send(ctx, worlds().insert(rows.world));
      if (!created.ok) {
        return codeOf(created) === '23505'
          ? err(conflict('world', 'already_exists'))
          : fail(created);
      }

      const writes = [
        ...chunks(rows.entities, WRITE_CHUNK).map((c) => ctx.client.from('entities').insert(c)),
        ...chunks(rows.relationships, WRITE_CHUNK).map((c) =>
          ctx.client.from('relationships').insert(c),
        ),
      ];
      // Entities first, then relationships (a relationship needs both endpoints), one chunk at a time.
      for (const write of writes) {
        const o = await send(ctx, write);
        if (!o.ok) return fail(o);
      }
      // The completion update does not bump the revision (worlds_bump_revision only fires on a
      // complete world), so a new world is at revision 1.
      if (rows.completion) {
        const done = await send(ctx, worlds().update(rows.completion).eq('id', id));
        if (!done.ok) return fail(done);
      }
      return getWorld(id);
    },

    getWorld,

    async listWorlds() {
      const rows = await fetchAll(ctx, (from, to) =>
        worlds()
          .select('*')
          .eq('import_status', 'complete')
          .order('created_at')
          .order('id')
          .range(from, to),
      );
      if (!rows.ok) return rows;
      const out: WorldSummary[] = [];
      for (const row of rows.value) {
        const s = mapped(
          () => worldSummaryFromRow(row, { userId: ctx.userId }),
          field(row, 'id') as string,
        );
        if (!s.ok) return s;
        out.push(s.value);
      }
      return ok(out);
    },

    async updateWorldMetadata(id, patch, expectedRevision) {
      const v = validateWorldMetadataPatch(patch);
      if (!v.ok) return v;
      const row = mapped(() => worldPatchToRow(v.value));
      if (!row.ok) return row;
      if (!isUuid(id)) return err(notFound('world', id));
      const revisionOk = Number.isSafeInteger(expectedRevision) && expectedRevision >= 1;
      if (revisionOk) {
        const o = await send(
          ctx,
          worlds()
            .update(row.value)
            .eq('id', id)
            .eq('revision', expectedRevision)
            .eq('import_status', 'complete')
            .select('*'),
        );
        if (!o.ok) return fail(o);
        const updated = rowsOf(o.data)[0];
        if (updated !== undefined) {
          return mapped(() => worldSummaryFromRow(updated, { userId: ctx.userId }), id);
        }
      }
      const exists = await worldRow(id);
      if (!exists.ok) return exists;
      return err(conflict('world', 'revision_mismatch'));
    },

    async deleteWorld(id) {
      if (!isUuid(id)) return err(notFound('world', id));
      const o = await send(ctx, worlds().delete().eq('id', id).select('id'));
      if (!o.ok) return fail(o);
      return rowsOf(o.data).length === 0 ? err(notFound('world', id)) : ok(undefined);
    },
  };
}
