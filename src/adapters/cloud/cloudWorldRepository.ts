/**
 * `WorldRepository` over the narrow cloud client (design 4.2, 5.2, 5.5, 5.10; R-14.4, R-17.1 AC3).
 *
 * Upload (P16.7). `createWorld` inserts the world as `uploading`, then its entities, then its
 * relationships, then completes it with the declared counts and the dataset hash. Rows go in chunks
 * of 500. When the platform answers a request as too large (`too_large`), the chunk size is halved
 * (floor 25) and the same rows are sent again; the smaller size is kept for the rest of the upload.
 * A chunk that is still refused at 25 rows ends the upload with `unavailable` (the classification
 * reaches `onCloudError` with reason `request_too_large`).
 *
 * Resume. A world that already exists under the same id is compared with the input (metadata,
 * declared counts, and every stored entity and relationship by key). If it is `uploading` and
 * everything stored is part of the input, only the missing rows are inserted and the world is
 * completed, so re-running an interrupted upload never re-inserts a row. If it is already
 * `complete` with the same content (the response of the completing update was lost), the stored
 * world is returned after the usual hash check. Any other difference is `conflict`
 * (`already_exists`) and nothing is written or deleted.
 *
 * Cleanup rule (design 5.5). `createWorld` never deletes a world, because a completion whose
 * response was lost may have committed. A failed upload leaves its `uploading` world in place
 * (revision 1, hidden from reads); the next `createWorld` with the same id resumes it. The only
 * automatic removal is `removeStaleUploads`: an `uploading` world older than 24 hours for which the
 * caller reports no pending work (a local copy, outbox operations, a capacity block) is deleted,
 * and only while it is still `uploading`. `deleteWorld` also works on an `uploading` world.
 *
 * Read (P16.8). `getWorld` and `listWorlds` return only `complete` worlds. Entities and
 * relationships are fetched in pages of 1,000 ordered by key and sorted here by code unit (the
 * database collation differs); their original import order is not stored. `getWorld` recomputes
 * the dataset hash from what it fetched and compares it with the stored one; a mismatch (or data
 * that cannot be hashed) is an `integrity` error and the world is never returned. `listWorlds`
 * loads no entities, so it checks nothing against the hash.
 */
import { computeDatasetHash, verifyDatasetHash } from '../../core/events';
import { deepEqual } from '../../core/model/immutable';
import type { NewWorld, World, WorldSummary } from '../../core/model/types';
import { validateNewWorld, validateWorldMetadataPatch } from '../../core/model/validate';
import { conflict, err, integrity, notFound, ok, validation, type Result } from '../../core/result';
import type { WorldRepository } from '../../services/repositories';
import {
  WRITE_CHUNK,
  byCodeUnit,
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
import {
  fromRows,
  toRows,
  worldPatchToRow,
  worldSummaryFromRow,
  type EntityInsertRow,
  type RelationshipInsertRow,
  type WorldInsertRow,
} from './mappers';
import { timestampToMs } from './rowCodec';
import { readSink } from './rowErrors';

/** Smallest chunk the upload falls back to when the platform keeps refusing a request as too large. */
export const MIN_WRITE_CHUNK = 25;
/** An `uploading` world older than this, with no pending work, may be removed (design 5.5). */
export const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

export interface StaleUploadOptions {
  /** The current time in milliseconds (injected so tests control it). */
  readonly now: number;
  /**
   * Whether the caller still needs this uploading world: a local copy, outbox operations for it, or
   * an operation blocked by capacity. A world for which this returns true, or throws, is kept.
   */
  readonly hasPendingWork: (worldId: string) => boolean | Promise<boolean>;
  /** Defaults to 24 hours. */
  readonly olderThanMs?: number;
}

export interface CloudWorldRepository extends WorldRepository {
  /**
   * Deletes the caller's `uploading` worlds that are older than the threshold and have no pending
   * work. Returns the ids removed. A world that completed in the meantime is never deleted.
   */
  removeStaleUploads(options: StaleUploadOptions): Promise<Result<readonly string[]>>;
  /**
   * The ids of every world of the caller, in any import state, without reading the world rows
   * themselves. "Delete all my data" uses it so an unfinished upload, or a row that fails
   * validation and so is missing from `listWorlds`, is still deleted.
   */
  listAllWorldIds(): Promise<Result<readonly string[]>>;
}

const byKey = (a: unknown, b: unknown): number => {
  const x = field(a, 'key');
  const y = field(b, 'key');
  return typeof x === 'string' && typeof y === 'string' ? byCodeUnit(x, y) : 0;
};

export const sameColumns = (row: unknown, expected: object, columns: readonly string[]): boolean =>
  columns.every((c) => deepEqual(field(row, c), (expected as Record<string, unknown>)[c]));

export const WORLD_COLUMNS = [
  'name',
  'description',
  'source_label',
  'is_synthetic',
  'schema_version',
  'flow_types',
  'entity_count',
  'relationship_count',
] as const;
export const ENTITY_COLUMNS = ['type', 'type_label', 'name', 'description', 'attributes'] as const;
export const RELATIONSHIP_COLUMNS = [
  'source_key',
  'destination_key',
  'type',
  'type_label',
  'attributes',
] as const;

/** What an existing world with the same id already holds, once it matches the input. */
type Existing =
  | { readonly status: 'complete' }
  | {
      readonly status: 'uploading';
      readonly entities: ReadonlySet<string>;
      readonly relationships: ReadonlySet<string>;
    };

/** Inserts rows in chunks, halving the chunk size (floor 25) when a request is refused as too large. */
export async function insertChunks(
  ctx: Ctx,
  table: 'entities' | 'relationships',
  rows: readonly object[],
  state: { size: number },
): Promise<Result<void>> {
  let at = 0;
  while (at < rows.length) {
    const batch = rows.slice(at, at + state.size);
    const o = await send(ctx, ctx.client.from(table).insert(batch));
    if (o.ok) {
      at += batch.length;
    } else if (o.classification.class === 'too_large' && state.size > MIN_WRITE_CHUNK) {
      state.size = Math.max(MIN_WRITE_CHUNK, Math.floor(state.size / 2));
    } else {
      return fail(o);
    }
  }
  return ok(undefined);
}

export function createWorldRepository(ctx: Ctx): CloudWorldRepository {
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
    const world = mapped(
      () =>
        fromRows(
          { world: row.value, entities: entities.value, relationships: relationships.value },
          { userId: ctx.userId },
        ),
      id,
    );
    if (!world.ok) return world;
    // R-14.4 AC4, R-8.5 AC2: recompute the hash of what was fetched. A world that does not match
    // its stored hash (or cannot be hashed) is never returned, so nothing can be derived from it.
    const stored = world.value.datasetHash;
    if (stored === undefined) return err(integrity('world', id));
    const verified = verifyDatasetHash(world.value, stored, ctx.keccak256);
    return verified.ok && verified.value ? world : err(integrity('world', id));
  }

  /** Compares the world stored under `rows.world.id` with the input, and reports what it holds. */
  async function reconcile(
    rows: {
      world: WorldInsertRow;
      entities: EntityInsertRow[];
      relationships: RelationshipInsertRow[];
    },
    hash: string,
  ): Promise<Result<Existing>> {
    const id = rows.world.id;
    const taken = conflict('world', 'already_exists');
    const o = await send(ctx, worlds().select('*').eq('id', id).maybeSingle());
    if (!o.ok) return fail(o);
    // Not visible to this user although the id is taken: it belongs to someone else.
    if (o.data === null || o.data === undefined) return err(taken);
    if (field(o.data, 'user_id') !== ctx.userId) return err(taken);
    if (!sameColumns(o.data, rows.world, WORLD_COLUMNS)) return err(taken);
    const status = field(o.data, 'import_status');
    if (status === 'complete') {
      // The children are covered by the hash that getWorld verifies against what is stored.
      return field(o.data, 'dataset_hash') === hash ? ok({ status: 'complete' }) : err(taken);
    }
    if (status !== 'uploading') return err(taken);

    const seen = async (
      table: 'entities' | 'relationships',
      wanted: readonly { readonly key: string }[],
      columns: readonly string[],
    ): Promise<Result<Set<string>>> => {
      const stored = await children(table, id);
      if (!stored.ok) return stored;
      const byWanted = new Map(wanted.map((r) => [r.key, r]));
      const keys = new Set<string>();
      for (const row of stored.value) {
        const key = field(row, 'key');
        const want = typeof key === 'string' ? byWanted.get(key) : undefined;
        if (typeof key !== 'string' || want === undefined || !sameColumns(row, want, columns)) {
          return err(taken); // a stored row that is not part of this input
        }
        keys.add(key);
      }
      return ok(keys);
    };
    const entities = await seen('entities', rows.entities, ENTITY_COLUMNS);
    if (!entities.ok) return entities;
    const relationships = await seen('relationships', rows.relationships, RELATIONSHIP_COLUMNS);
    if (!relationships.ok) return relationships;
    return ok({
      status: 'uploading',
      entities: entities.value,
      relationships: relationships.value,
    });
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

      let have: Extract<Existing, { status: 'uploading' }> = {
        status: 'uploading',
        entities: new Set(),
        relationships: new Set(),
      };
      const created = await send(ctx, worlds().insert(rows.world));
      if (!created.ok) {
        if (codeOf(created) !== '23505') return fail(created);
        const existing = await reconcile(rows, hash.value);
        if (!existing.ok) return existing;
        if (existing.value.status === 'complete') return getWorld(id);
        have = existing.value;
      }

      // Entities first, then relationships (a relationship needs both endpoints).
      const state = { size: WRITE_CHUNK };
      const entities = await insertChunks(
        ctx,
        'entities',
        rows.entities.filter((e) => !have.entities.has(e.key)),
        state,
      );
      if (!entities.ok) return entities;
      const relationships = await insertChunks(
        ctx,
        'relationships',
        rows.relationships.filter((r) => !have.relationships.has(r.key)),
        state,
      );
      if (!relationships.ok) return relationships;

      // The completion update does not bump the revision (worlds_bump_revision only fires on a
      // complete world), so a new world is at revision 1. The status filter keeps a second client
      // that finishes the same upload from re-updating (and so bumping) a complete world.
      if (rows.completion) {
        const done = await send(
          ctx,
          worlds().update(rows.completion).eq('id', id).eq('import_status', 'uploading'),
        );
        if (!done.ok) {
          // world_import_guard: the stored rows do not match the declared counts.
          if (codeOf(done) === '23514') return err(integrity('world', id));
          // The update may have committed with its response lost: look before giving up.
          const row = await worldRow(id);
          if (!row.ok || field(row.value, 'dataset_hash') !== hash.value) return fail(done);
        }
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

    async listAllWorldIds() {
      const rows = await fetchAll(ctx, (from, to) =>
        worlds().select('id').eq('user_id', ctx.userId).order('id').range(from, to),
      );
      if (!rows.ok) return rows;
      const ids: string[] = [];
      for (const row of rows.value) {
        const id = field(row, 'id');
        if (isUuid(id)) ids.push(id);
      }
      return ok(ids);
    },

    async removeStaleUploads(options) {
      const rows = await fetchAll(ctx, (from, to) =>
        worlds()
          .select('id,created_at')
          .eq('import_status', 'uploading')
          .order('created_at')
          .order('id')
          .range(from, to),
      );
      if (!rows.ok) return rows;
      const threshold = options.olderThanMs ?? STALE_UPLOAD_MS;
      const removed: string[] = [];
      for (const row of rows.value) {
        const id = field(row, 'id');
        if (!isUuid(id)) continue;
        const created = mapped(
          () => timestampToMs(readSink('worlds'), 'created_at', field(row, 'created_at')),
          id,
        );
        if (!created.ok) return created;
        if (options.now - created.value < threshold) continue;
        let pending: boolean;
        try {
          pending = await options.hasPendingWork(id);
        } catch {
          pending = true;
        }
        if (pending) continue;
        const o = await send(
          ctx,
          worlds().delete().eq('id', id).eq('import_status', 'uploading').select('id'),
        );
        if (!o.ok) return fail(o);
        if (rowsOf(o.data).length > 0) removed.push(id);
      }
      return ok(removed);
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
