/**
 * The row steps of stored files as separate idempotent calls (design 5.2 `file.*`, `backup.*`),
 * for the outbox runner. The bytes are never queued: a Storage upload needs a connection
 * (R-16.4). These operations only reserve the row, mark it uploaded once the object is seen in
 * Storage, and remove object and row. Paths are built in `storagePaths.ts` and checked by the
 * own-folder guard before any request.
 */
import { conflict, err, notFound, ok, unavailable, type Result } from '../../core/result';
import type { FileOps } from '../../services/sync/ports';
import type { ReserveBackupPayload, ReserveFilePayload } from '../../services/sync/operations';
import type { StoredFileKind } from '../../services/storage/types';
import { codeOf, fail, send } from './cloudSupport';
import {
  createFilesCtx,
  deleteOwnRow,
  guarded,
  markRowUploaded,
  ownObjectExists,
  removeOwnObject,
  selectOneOwnRow,
  type CloudFilesOptions,
} from './cloudStoredFiles';
import { TABLE_OF_KIND } from './fileMappers';
import { backupPath, sourceCsvPath } from './storagePaths';

export function createFileOps(options: CloudFilesOptions): FileOps {
  const ctx = createFilesCtx(options);

  return {
    async reserve(kind: StoredFileKind, payload: ReserveFilePayload | ReserveBackupPayload) {
      const isBackup = 'gzip' in payload;
      const path = guarded(() =>
        isBackup
          ? backupPath(ctx.userId, payload.id, payload.gzip)
          : sourceCsvPath(ctx.userId, payload.worldId, payload.id),
      );
      if (!path.ok) return path;
      const row = isBackup
        ? {
            id: payload.id,
            world_id: payload.worldId,
            world_name: payload.name,
            size_bytes: payload.sizeBytes,
            sha256: payload.sha256,
            storage_path: path.value,
          }
        : {
            id: payload.id,
            world_id: payload.worldId,
            role: payload.role,
            original_name: payload.name,
            size_bytes: payload.sizeBytes,
            sha256: payload.sha256,
            storage_path: path.value,
          };
      const o = await send(ctx, ctx.client.from(TABLE_OF_KIND[kind]).insert(row));
      if (o.ok) return ok(undefined);
      if (codeOf(o) !== '23505') return fail(o);
      // The id or the (world, hash) pair is taken. It is a replay only when it is this very row.
      const existing = await selectOneOwnRow(ctx, kind, 'id', payload.id);
      if (!existing.ok) return existing;
      return existing.value?.sha256 === payload.sha256 && existing.value.storagePath === path.value
        ? ok(undefined)
        : err(conflict('stored_file', 'already_exists'));
    },

    async markUploaded(kind, id) {
      const row = await selectOneOwnRow(ctx, kind, 'id', id);
      if (!row.ok) return row;
      if (row.value === null) return err(notFound('stored_file', id));
      if (row.value.uploadState === 'uploaded') return ok(true);
      const there = await ownObjectExists(ctx, kind, row.value.storagePath);
      if (!there.ok) return there;
      if (!there.value) return ok(false);
      const marked = await markRowUploaded(ctx, kind, id);
      return marked.ok ? ok(true) : marked;
    },

    async remove(kind, id): Promise<Result<void>> {
      const row = await selectOneOwnRow(ctx, kind, 'id', id);
      if (!row.ok) return row;
      if (row.value === null) return ok(undefined);
      const removed = await removeOwnObject(ctx, kind, row.value.storagePath);
      if (!removed.ok) return removed;
      // The object is still there: the row stays, so the object stays findable.
      if (!removed.value) return err(unavailable());
      const gone = await deleteOwnRow(ctx, kind, id, null);
      return gone.ok ? ok(undefined) : gone;
    },
  };
}
