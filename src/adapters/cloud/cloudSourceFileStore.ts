/**
 * Optional original CSV retention (design 4.4, 5.11; R-15.3, R-15.4, R-15.5 AC1 and AC2).
 *
 * Retain, per file: compute the SHA-256, reserve a `source_files` row (state `reserved`), upload the
 * object, mark the row `uploaded`. The unique `(world_id, sha256)` constraint is the duplicate
 * check: an insert that hits it sends nothing. If the upload fails, the same call deletes the
 * reserved row (the compensating action). If that cannot be done, the row stays `reserved` and is
 * found by "Check stored files". A failed upload whose answer was lost may leave an object with no
 * row; that too is found by the check, not removed here.
 *
 * Nothing here deletes a world, and nothing builds a path except `storagePaths.ts`.
 */
import {
  err,
  integrity,
  notFound,
  ok,
  unavailable,
  validation,
  type AppError,
  type Result,
} from '../../core/result';
import {
  MAX_SOURCE_FILE_BYTES,
  type FileFailure,
  type RetainResult,
  type SourceFileInput,
  type SourceFileStore,
  type StoredFile,
  type WorldFilesRemoval,
} from '../../services/storage/types';
import { fail, isUuid, send } from './cloudSupport';
import {
  BUCKET_OF_KIND,
  createFilesCtx,
  deleteOwnRow,
  failureOf,
  guarded,
  listOwnObjects,
  markRowUploaded,
  removeOwnObject,
  selectOneOwnRow,
  selectOwnRows,
  sendStorage,
  type CloudFilesOptions,
  type FilesCtx,
} from './cloudStoredFiles';
import type { CapacityKind } from './capacitySignals';
import { str } from './rowCodec';
import { RowValidationError, writeSink } from './rowErrors';
import { assertOwnPath, sourceCsvPath } from './storagePaths';

const CSV_CONTENT_TYPE = 'text/csv';

/**
 * A copy of the context that also remembers whether any call was answered as `capacity`, and of
 * which kind. A `space` answer outranks `service` (as in the capacity store); a capacity answer
 * without a kind counts as `service`.
 */
function tracked(ctx: FilesCtx): {
  readonly ctx: FilesCtx;
  readonly capacity: () => boolean;
  readonly capacityKind: () => CapacityKind | undefined;
} {
  let kind: CapacityKind | undefined;
  return {
    ctx: {
      ...ctx,
      onCloudError: (c) => {
        if (c.class === 'capacity')
          kind = kind === 'space' ? 'space' : (c.capacityKind ?? 'service');
        ctx.onCloudError?.(c);
      },
    },
    capacity: () => kind !== undefined,
    capacityKind: () => kind,
  };
}

function invalid(field: string, issue: string, tooLarge = false): RetainFailure {
  return {
    failure: { error: validation([{ field, issue }]), capacity: false, tooLarge },
    cleaned: true,
  };
}

interface RetainFailure {
  readonly failure: FileFailure;
  readonly cleaned: boolean;
}

export function createSourceFileStore(options: CloudFilesOptions): SourceFileStore {
  const ctx = createFilesCtx(options);

  async function retainOne(worldId: string, input: SourceFileInput): Promise<RetainResult> {
    const name = typeof input.name === 'string' ? input.name : '';
    const problem = check(worldId, input);
    if (problem) return { status: 'failed', name, ...problem };

    let sha256: string;
    try {
      sha256 = await ctx.sha256(input.file);
    } catch {
      return { status: 'failed', name, ...invalid('file', 'unreadable') };
    }

    const id = ctx.newId();
    const pathResult = guarded(() => sourceCsvPath(ctx.userId, worldId, id));
    if (!pathResult.ok) return { status: 'failed', name, ...invalid('id', 'bad_format') };
    const path = pathResult.value;

    // 1. Reserve. The unique (world_id, sha256) answers "already kept" before any upload.
    const reserved = await send(
      ctx,
      ctx.client.from('source_files').insert({
        id,
        world_id: worldId,
        role: input.role,
        original_name: name,
        size_bytes: input.file.size,
        sha256,
        storage_path: path,
      }),
    );
    if (!reserved.ok) {
      if (reserved.error.code === '23505') return duplicateOf(worldId, sha256, name);
      return { status: 'failed', name, failure: failureOf(reserved), cleaned: true };
    }

    const retyped = new Blob([input.file], { type: CSV_CONTENT_TYPE });

    // 2. Upload. No upsert: an existing object is an error, never an overwrite.
    const uploaded = await sendStorage(
      ctx,
      // supabase-js sends a Blob with the Blob's own type and ignores `contentType`, and a file
      // picker may report no type or a spreadsheet type, so the bytes are retyped here.
      ctx.storage.from(BUCKET_OF_KIND.source_csv).upload(path, retyped, {
        contentType: CSV_CONTENT_TYPE,
        upsert: false,
      }),
    );
    if (!uploaded.ok) {
      // 3a. Compensating action: remove the reserved row now, if we can.
      const removed = await deleteOwnRow(ctx, 'source_csv', id, 'reserved');
      return {
        status: 'failed',
        name,
        failure: failureOf(uploaded),
        cleaned: removed.ok,
      };
    }

    // 3b. Mark uploaded. A lost answer is checked by reading the row.
    const marked = await markUploaded(id);
    if (!marked.ok) return { status: 'unmarked', name, failure: marked.error };
    return { status: 'stored', name, file: marked.value };
  }

  async function markUploaded(id: string): Promise<Result<StoredFile, FileFailure>> {
    const done = await markRowUploaded(ctx, 'source_csv', id);
    const row = await selectOneOwnRow(ctx, 'source_csv', 'id', id);
    if (row.ok && row.value?.uploadState === 'uploaded') return ok(row.value);
    const failure: FileFailure = {
      error: !done.ok ? done.error : !row.ok ? row.error : integrity('stored_file', id),
      capacity: false,
      tooLarge: false,
    };
    return err(failure);
  }

  async function duplicateOf(worldId: string, sha256: string, name: string): Promise<RetainResult> {
    const rows = await selectOwnRows(ctx, 'source_csv', (q) =>
      q.eq('world_id', worldId).eq('sha256', sha256),
    );
    const existing = rows.ok ? rows.value[0] : undefined;
    if (existing?.uploadState === 'uploaded') return { status: 'duplicate', name };
    if (existing) return { status: 'in_progress', name };
    const failure: FileFailure = {
      error: rows.ok ? integrity('stored_file') : rows.error,
      capacity: false,
      tooLarge: false,
    };
    return { status: 'failed', name, failure, cleaned: true };
  }

  function check(worldId: string, input: SourceFileInput): RetainFailure | null {
    if (!isUuid(worldId)) return invalid('worldId', 'bad_format');
    if (!['entities', 'relationships', 'edge_list'].includes(input.role)) {
      return invalid('role', 'invalid_value');
    }
    try {
      str(writeSink('source_files'), 'original_name', input.name, 1, 255);
    } catch (e) {
      if (e instanceof RowValidationError) return invalid('name', e.reason);
      throw e;
    }
    if (input.file.size < 1) return invalid('file', 'too_short');
    if (input.file.size > MAX_SOURCE_FILE_BYTES) return invalid('file', 'too_long', true);
    return null;
  }

  return {
    async retain(worldId, files) {
      const out: RetainResult[] = [];
      for (const file of files) {
        try {
          out.push(await retainOne(worldId, file));
        } catch {
          // Never throws: an unexpected error is reported as a failed file.
          out.push({
            status: 'failed',
            name: typeof file.name === 'string' ? file.name : '',
            failure: {
              error: validation([{ field: 'file', issue: 'unreadable' }]),
              capacity: false,
              tooLarge: false,
            },
            cleaned: false,
          });
        }
      }
      return out;
    },

    async list(worldId) {
      if (!isUuid(worldId)) return ok([]);
      return selectOwnRows(ctx, 'source_csv', (q) => q.eq('world_id', worldId));
    },

    async download(fileId) {
      if (!isUuid(fileId)) return err(notFound('stored_file', fileId));
      const row = await selectOneOwnRow(ctx, 'source_csv', 'id', fileId);
      if (!row.ok) return row;
      if (row.value?.uploadState !== 'uploaded') {
        return err(notFound('stored_file', fileId));
      }
      const path = guarded(() => assertOwnPath(ctx.userId, row.value?.storagePath ?? ''));
      if (!path.ok) return path;
      const o = await sendStorage(
        ctx,
        ctx.storage.from(BUCKET_OF_KIND.source_csv).download(path.value),
      );
      if (!o.ok) return fail(o);
      if (o.data === null) return err(integrity('stored_file', fileId));
      // The bytes must be the ones that were stored (R-15.3 AC2 records the hash for this).
      let digest: string;
      try {
        digest = await ctx.sha256(o.data);
      } catch {
        return err(integrity('stored_file', fileId));
      }
      if (digest !== row.value.sha256 || o.data.size !== row.value.sizeBytes) {
        return err(integrity('stored_file', fileId));
      }
      return ok({ name: row.value.name, file: o.data });
    },

    async remove(fileId) {
      const refusal = (error: AppError, capacityKind?: CapacityKind): FileFailure => ({
        error,
        capacity: capacityKind !== undefined,
        ...(capacityKind === undefined ? {} : { capacityKind }),
        tooLarge: false,
      });
      if (!isUuid(fileId)) return err(refusal(notFound('stored_file', fileId)));
      const row = await selectOneOwnRow(ctx, 'source_csv', 'id', fileId);
      if (!row.ok) return err(refusal(row.error));
      if (row.value === null) return err(refusal(notFound('stored_file', fileId)));
      // Object first. If it cannot be removed the row stays, so nothing is orphaned silently.
      const t = tracked(ctx);
      const removed = await removeOwnObject(t.ctx, 'source_csv', row.value.storagePath);
      if (!removed.ok) return err(refusal(removed.error, t.capacityKind()));
      if (!removed.value) return err(refusal(unavailable()));
      const gone = await deleteOwnRow(ctx, 'source_csv', fileId, null);
      if (!gone.ok) return err(refusal(gone.error));
      return ok(undefined);
    },

    async removeWorldFiles(worldId): Promise<Result<WorldFilesRemoval>> {
      if (!isUuid(worldId))
        return ok({ removed: 0, orphans: [], listingFailed: false, capacity: false });
      const rows = await selectOwnRows(ctx, 'source_csv', (q) => q.eq('world_id', worldId));
      if (!rows.ok) return rows; // rows unreadable: nothing was changed, the caller stops
      const paths = new Set<string>(rows.value.map((r) => r.storagePath));
      const listed = await listOwnObjects(ctx, 'source_csv', [worldId]);
      const listingFailed = !listed.ok;
      if (listed.ok) for (const o of listed.value.objects) paths.add(o.path);

      let removed = 0;
      const t = tracked(ctx);
      const orphans: string[] = [];
      for (const path of paths) {
        const r = await removeOwnObject(t.ctx, 'source_csv', path);
        if (r.ok && r.value) removed += 1;
        else orphans.push(path);
      }
      const capacityKind = t.capacityKind();
      return ok({
        removed,
        orphans,
        listingFailed,
        capacity: capacityKind !== undefined,
        ...(capacityKind === undefined ? {} : { capacityKind }),
      });
    },
  };
}
