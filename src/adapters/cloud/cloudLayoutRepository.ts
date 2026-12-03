/**
 * `LayoutRepository` over the narrow cloud client (design 5.9).
 *
 * One row per world. The first write is an `insert` (revision 1 by default). Later writes are
 * `update ... where world_id = ? and revision = ?`; the `layout_versioning` trigger keeps the
 * previous positions and increments the revision. The merge of local moves into the stored
 * positions happens here against the revision the caller names, not in SQL. The merge is
 * `core/layout` `mergeMoves`; the rebase loop (3 attempts) is `writeWithRebase` in the caller.
 */
import { mergeMoves } from '../../core/layout';
import type { StoredLayout, StoredPositions } from '../../core/model/types';
import { validateLayoutMoves } from '../../core/model/validate';
import { conflict, err, notFound, ok, validation, type Result } from '../../core/result';
import type { LayoutRepository } from '../../services/repositories';
import {
  codeOf,
  fail,
  isUuid,
  mapped,
  missingEntityKeys,
  rowsOf,
  send,
  worldExists,
  type Ctx,
} from './cloudSupport';
import { layoutFromRow, layoutToRow } from './mappers';

type Stored = { readonly layout: StoredLayout; readonly row: unknown } | null;

export function createLayoutRepository(ctx: Ctx): LayoutRepository {
  const layouts = () => ctx.client.from('world_layouts');
  const empty = (worldId: string): StoredLayout => ({ worldId, positions: {}, revision: 0 });

  async function load(worldId: string): Promise<Result<Stored>> {
    if (!isUuid(worldId)) return err(notFound('world', worldId));
    const exists = await worldExists(ctx, worldId);
    if (!exists.ok) return exists;
    if (!exists.value) return err(notFound('world', worldId));
    const o = await send(ctx, layouts().select('*').eq('world_id', worldId).maybeSingle());
    if (!o.ok) return fail(o);
    if (o.data === null || o.data === undefined) return ok(null);
    const layout = mapped(() => layoutFromRow(o.data, { userId: ctx.userId }), worldId);
    return layout.ok ? ok({ layout: layout.value, row: o.data }) : layout;
  }

  /** Writes `positions` as the next revision. `current` is the stored layout, or null for none. */
  async function write(
    worldId: string,
    current: StoredLayout | null,
    positions: StoredPositions,
  ): Promise<Result<StoredLayout>> {
    const row = mapped(() => layoutToRow(worldId, positions));
    if (!row.ok) return row;
    if (current === null) {
      const o = await send(ctx, layouts().insert(row.value).select('*').single());
      if (!o.ok) {
        // Another writer stored a first layout between our read and our insert.
        if (codeOf(o) === '23505') return err(conflict('layout', 'revision_mismatch'));
        if (codeOf(o) === '23503') return err(notFound('world', worldId));
        return fail(o);
      }
      return mapped(() => layoutFromRow(o.data, { userId: ctx.userId }), worldId);
    }
    const o = await send(
      ctx,
      layouts()
        .update({ positions: row.value.positions })
        .eq('world_id', worldId)
        .eq('revision', current.revision)
        .select('*'),
    );
    if (!o.ok) return fail(o);
    const updated = rowsOf(o.data)[0];
    if (updated === undefined) {
      const again = await load(worldId);
      if (!again.ok) return again;
      return err(conflict('layout', 'revision_mismatch'));
    }
    return mapped(() => layoutFromRow(updated, { userId: ctx.userId }), worldId);
  }

  return {
    async getLayout(worldId) {
      const stored = await load(worldId);
      if (!stored.ok) return stored;
      return ok(stored.value === null ? empty(worldId) : stored.value.layout);
    },

    async applyLayout(worldId, localMoves, expectedRevision) {
      const v = validateLayoutMoves(localMoves);
      if (!v.ok) return v;
      const stored = await load(worldId);
      if (!stored.ok) return stored;
      const keys = Object.keys(v.value);
      const missing = await missingEntityKeys(ctx, worldId, keys);
      if (!missing.ok) return missing;
      const issues = keys.flatMap((k, i) =>
        missing.value.has(k) ? [{ field: `moves[${String(i)}]`, issue: 'unknown_entity' }] : [],
      );
      if (issues.length > 0) return err(validation(issues));
      const current = stored.value?.layout ?? null;
      if ((current?.revision ?? 0) !== expectedRevision) {
        return err(conflict('layout', 'revision_mismatch'));
      }
      return write(worldId, current, mergeMoves(current?.positions ?? {}, v.value));
    },

    async resetLayout(worldId, expectedRevision) {
      const stored = await load(worldId);
      if (!stored.ok) return stored;
      const current = stored.value?.layout ?? null;
      if ((current?.revision ?? 0) !== expectedRevision) {
        return err(conflict('layout', 'revision_mismatch'));
      }
      return write(worldId, current, {});
    },

    async restorePreviousLayout(worldId, expectedRevision) {
      const stored = await load(worldId);
      if (!stored.ok) return stored;
      const current = stored.value?.layout ?? null;
      if ((current?.revision ?? 0) !== expectedRevision) {
        return err(conflict('layout', 'revision_mismatch'));
      }
      if (current?.previous === undefined) return err(conflict('layout', 'invalid_transition'));
      return write(worldId, current, current.previous.positions);
    },
  };
}
