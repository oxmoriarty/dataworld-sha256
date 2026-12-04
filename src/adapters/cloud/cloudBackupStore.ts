/**
 * Optional cloud backups (design 4.4, 5.11, 11.1; R-18.5, R-15.2 AC2, R-15.5 AC1).
 *
 * Save, per file: check the platform maximum, compute the SHA-256, reserve a `world_backups` row
 * (state `reserved`), upload the object, mark the row `uploaded`. If the upload fails, the same
 * call deletes the reserved row (the compensating action); if that cannot be done the row stays
 * `reserved` and "Check stored files" finds it. A file over the bucket maximum is refused before
 * anything is reserved or sent. There is no count limit and no overwrite: the path contains the
 * new backup id, and the upload never upserts.
 *
 * The steps are direct calls and are not queued: the Storage upload needs a connection (R-16.4),
 * the same as for kept CSV files. The `backup.*` outbox handlers remain for replays by a script.
 *
 * Removing deletes the object first and then the row, so a failed removal leaves a row that still
 * points at its object. Nothing builds a path except `storagePaths.ts`.
 */
import {
  err,
  integrity,
  notFound,
  ok,
  unavailable,
  validation,
  type AppError,
} from '../../core/result';
import {
  MAX_CLOUD_BACKUP_BYTES,
  type BackupSaveInput,
  type BackupSaveResult,
  type BackupStore,
  type FileFailure,
} from '../../services/storage/types';
import type { CapacityKind } from './capacitySignals';
import { fail, isUuid, send } from './cloudSupport';
import {
  BUCKET_OF_KIND,
  createFilesCtx,
  deleteOwnRow,
  failureOf,
  guarded,
  markRowUploaded,
  removeOwnObject,
  selectOneOwnRow,
  selectOwnRows,
  sendStorage,
  tracked,
  type CloudFilesOptions,
} from './cloudStoredFiles';
import { assertOwnPath, backupPath } from './storagePaths';

const NAME_MAX = 120;

const refused = (field: string, issue: string): BackupSaveResult => ({
  status: 'failed',
  failure: { error: validation([{ field, issue }]), capacity: false, tooLarge: false },
  cleaned: true,
});

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  const buffer =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Response(blob).arrayBuffer();
  return new Uint8Array(buffer);
}

export function createBackupStore(options: CloudFilesOptions): BackupStore {
  const ctx = createFilesCtx(options);

  async function saveOne(input: BackupSaveInput): Promise<BackupSaveResult> {
    const size = input.bytes.length;
    if (size > MAX_CLOUD_BACKUP_BYTES) {
      return { status: 'too_large', sizeBytes: size, maxBytes: MAX_CLOUD_BACKUP_BYTES };
    }
    if (size < 1) return refused('file', 'too_short');
    if (input.worldId !== null && !isUuid(input.worldId)) return refused('worldId', 'bad_format');
    if (input.worldName.length < 1 || input.worldName.length > NAME_MAX) {
      return refused('worldName', input.worldName.length < 1 ? 'too_short' : 'too_long');
    }
    const contentType = input.gzip ? 'application/gzip' : 'application/json';
    // supabase-js sends a Blob with the Blob's own type, so the bytes are typed here.
    const blob = new Blob([new Uint8Array(input.bytes)], { type: contentType });
    let sha256: string;
    try {
      sha256 = await ctx.sha256(blob);
    } catch {
      return refused('file', 'unreadable');
    }

    const id = ctx.newId();
    const path = guarded(() => backupPath(ctx.userId, id, input.gzip));
    if (!path.ok) return refused('id', 'bad_format');

    // 1. Reserve the row and the path (R-15.2 AC2).
    const reserved = await send(
      ctx,
      ctx.client.from('world_backups').insert({
        id,
        world_id: input.worldId,
        world_name: input.worldName,
        size_bytes: size,
        sha256,
        storage_path: path.value,
      }),
    );
    if (!reserved.ok) {
      return { status: 'failed', failure: failureOf(reserved), cleaned: true };
    }

    // 2. Upload. No upsert: an existing object is an error, never an overwrite.
    const uploaded = await sendStorage(
      ctx,
      ctx.storage
        .from(BUCKET_OF_KIND.backup)
        .upload(path.value, blob, { contentType, upsert: false }),
    );
    if (!uploaded.ok) {
      // 3a. Compensating action: remove the reserved row now, if we can.
      const removed = await deleteOwnRow(ctx, 'backup', id, 'reserved');
      return { status: 'failed', failure: failureOf(uploaded), cleaned: removed.ok };
    }

    // 3b. Mark uploaded. A lost answer is checked by reading the row.
    const marked = await markRowUploaded(ctx, 'backup', id);
    const row = await selectOneOwnRow(ctx, 'backup', 'id', id);
    if (row.ok && row.value?.uploadState === 'uploaded')
      return { status: 'stored', file: row.value };
    const error: AppError = !marked.ok
      ? marked.error
      : !row.ok
        ? row.error
        : integrity('stored_file', id);
    return { status: 'unmarked', failure: { error, capacity: false, tooLarge: false } };
  }

  return {
    async save(input) {
      try {
        return await saveOne(input);
      } catch {
        // Never throws: an unexpected error is reported as a failed save.
        return refused('file', 'unreadable');
      }
    },

    list: () => selectOwnRows(ctx, 'backup', (q) => q.eq('upload_state', 'uploaded')),

    async download(id) {
      if (!isUuid(id)) return err(notFound('stored_file', id));
      const row = await selectOneOwnRow(ctx, 'backup', 'id', id);
      if (!row.ok) return row;
      if (row.value?.uploadState !== 'uploaded') return err(notFound('stored_file', id));
      const file = row.value;
      const path = guarded(() => assertOwnPath(ctx.userId, file.storagePath));
      if (!path.ok) return path;
      const o = await sendStorage(
        ctx,
        ctx.storage.from(BUCKET_OF_KIND.backup).download(path.value),
      );
      if (!o.ok) return fail(o);
      if (o.data === null) return err(integrity('stored_file', id));
      // The bytes must be the ones that were stored: size first, then the recorded SHA-256.
      if (o.data.size !== file.sizeBytes) return err(integrity('stored_file', id));
      let digest: string;
      let bytes: Uint8Array;
      try {
        digest = await ctx.sha256(o.data);
        bytes = await bytesOf(o.data);
      } catch {
        return err(integrity('stored_file', id));
      }
      if (digest !== file.sha256 || bytes.length !== file.sizeBytes) {
        return err(integrity('stored_file', id));
      }
      return ok({ file, bytes, gzip: file.storagePath.endsWith('.gz') });
    },

    async remove(id) {
      const refusal = (error: AppError, capacityKind?: CapacityKind): FileFailure => ({
        error,
        capacity: capacityKind !== undefined,
        ...(capacityKind === undefined ? {} : { capacityKind }),
        tooLarge: false,
      });
      if (!isUuid(id)) return err(refusal(notFound('stored_file', id)));
      const row = await selectOneOwnRow(ctx, 'backup', 'id', id);
      if (!row.ok) return err(refusal(row.error));
      if (row.value === null) return err(refusal(notFound('stored_file', id)));
      // Object first. If it cannot be removed the row stays, so nothing is orphaned silently.
      const t = tracked(ctx);
      const removed = await removeOwnObject(t.ctx, 'backup', row.value.storagePath);
      if (!removed.ok) return err(refusal(removed.error, t.capacityKind()));
      if (!removed.value) return err(refusal(unavailable()));
      const gone = await deleteOwnRow(ctx, 'backup', id, null);
      if (!gone.ok) return err(refusal(gone.error));
      return ok(undefined);
    },
  };
}
