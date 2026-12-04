/**
 * Plumbing for the file code (P16.11): sending a Storage call without ever throwing, reading the
 * user's own metadata rows, and the gateway that the reconciliation routine is built from.
 *
 * Every path is built in `storagePaths.ts` and passes `assertOwnPath` before a request is made.
 * A path or listing entry that fails the guard is ignored or refused, never sent. Every query also
 * filters on `user_id = <own id>`, so the code does not depend on RLS alone.
 */
import { err, ok, permissionDenied, type Result } from '../../core/result';
import type {
  FileFailure,
  ObjectListing,
  StoredFile,
  StoredFileKind,
  StoredFilesGateway,
  StoredObject,
  UploadState,
} from '../../services/storage/types';
import type { CloudClient, CloudError, CloudQuery } from './cloudClient';
import type { BucketName, CloudStorage, StorageFailure } from './cloudStorage';
import type { CapacityKind } from './capacitySignals';
import { classifyCloudError } from './classifyCloudError';
import {
  appError,
  fail,
  fetchAll,
  mapped,
  rowsOf,
  send,
  type Outcome,
  type Reporter,
} from './cloudSupport';
import { BACKUP_COLUMNS, FILE_COLUMNS, TABLE_OF_KIND, storedFileFromRow } from './fileMappers';
import { timestampToMs } from './rowCodec';
import { readSink } from './rowErrors';
import { sha256Hex, type Sha256Hex } from './sha256';
import {
  BACKUP_BUCKET,
  SOURCE_BUCKET,
  assertOwnPath,
  ownFolder,
  parentFolder,
  ForeignPathError,
} from './storagePaths';

export interface CloudFilesOptions {
  readonly client: CloudClient;
  readonly storage: CloudStorage;
  /** The signed-in user. Every path and every row is bound to this id. */
  readonly userId: string;
  readonly onCloudError?: Reporter['onCloudError'];
  readonly isOnline?: Reporter['isOnline'];
  /** Defaults to Web Crypto. */
  readonly sha256?: Sha256Hex;
  /** Id for a new file. Defaults to `crypto.randomUUID`. */
  readonly newId?: () => string;
}

export interface FilesCtx extends Reporter {
  readonly client: CloudClient;
  readonly storage: CloudStorage;
  readonly userId: string;
  readonly sha256: Sha256Hex;
  readonly newId: () => string;
}

export function createFilesCtx(o: CloudFilesOptions): FilesCtx {
  return {
    client: o.client,
    storage: o.storage,
    userId: o.userId,
    sha256: o.sha256 ?? sha256Hex,
    newId: o.newId ?? (() => crypto.randomUUID()),
    ...(o.onCloudError ? { onCloudError: o.onCloudError } : {}),
    ...(o.isOnline ? { isOnline: o.isOnline } : {}),
  };
}

export const BUCKET_OF_KIND: Record<StoredFileKind, BucketName> = {
  source_csv: SOURCE_BUCKET,
  backup: BACKUP_BUCKET,
};

const NO_ERROR: CloudError = { code: '', message: '', details: '', hint: '' };
export const PAGE = 100;

/** Awaits a Storage call. A thrown error is treated like a failed request. Never throws. */
export async function sendStorage<D>(
  ctx: Reporter,
  call: PromiseLike<{ readonly data: D; readonly error: StorageFailure | null }>,
): Promise<Outcome & ({ ok: true; data: D } | { ok: false })> {
  const online = ctx.isOnline ? { online: ctx.isOnline() } : {};
  let response: { readonly data: D; readonly error: StorageFailure | null };
  try {
    response = await call;
  } catch (e) {
    const classification = classifyCloudError(e, online);
    ctx.onCloudError?.(classification);
    return { ok: false, error: NO_ERROR, status: 0, classification };
  }
  if (response.error === null) return { ok: true, data: response.data, status: 200 };
  const classification = classifyCloudError(response.error, online);
  ctx.onCloudError?.(classification);
  return { ok: false, error: NO_ERROR, status: response.error.status ?? 0, classification };
}

/** What the UI may say about a failed call: a fixed `AppError` plus two flags. */
export function failureOf(o: Extract<Outcome, { ok: false }>): FileFailure {
  return {
    error: appError(o),
    capacity: o.classification.class === 'capacity',
    ...(o.classification.capacityKind ? { capacityKind: o.classification.capacityKind } : {}),
    tooLarge: o.classification.class === 'too_large',
  };
}

/** The guard turned into a result: a path outside the own folder is refused, not thrown. */
export function guarded<T>(run: () => T): Result<T> {
  try {
    return ok(run());
  } catch (e) {
    if (e instanceof ForeignPathError) return err(permissionDenied());
    throw e;
  }
}

const columnsOf = (kind: StoredFileKind): string =>
  kind === 'source_csv' ? FILE_COLUMNS : BACKUP_COLUMNS;

/** The caller's own rows of one metadata table that match `apply`, oldest first. */
export async function selectOwnRows(
  ctx: FilesCtx,
  kind: StoredFileKind,
  apply: (q: CloudQuery) => CloudQuery,
): Promise<Result<StoredFile[]>> {
  const table = TABLE_OF_KIND[kind];
  const rows = await fetchAll(ctx, (from, to) =>
    apply(ctx.client.from(table).select(columnsOf(kind)).eq('user_id', ctx.userId))
      .order('created_at')
      .order('id')
      .range(from, to),
  );
  if (!rows.ok) return rows;
  return mapped(() => rows.value.map((r) => storedFileFromRow(kind, r, { userId: ctx.userId })));
}

export async function selectOneOwnRow(
  ctx: FilesCtx,
  kind: StoredFileKind,
  column: 'id' | 'storage_path',
  value: string,
): Promise<Result<StoredFile | null>> {
  const o = await send(
    ctx,
    ctx.client
      .from(TABLE_OF_KIND[kind])
      .select(columnsOf(kind))
      .eq('user_id', ctx.userId)
      .eq(column, value)
      .maybeSingle(),
  );
  if (!o.ok) return fail(o);
  if (o.data === null || o.data === undefined) return ok(null);
  return mapped(() => storedFileFromRow(kind, o.data, { userId: ctx.userId }));
}

export async function deleteOwnRow(
  ctx: FilesCtx,
  kind: StoredFileKind,
  id: string,
  state: UploadState | null,
): Promise<Result<boolean>> {
  let q = ctx.client.from(TABLE_OF_KIND[kind]).delete().eq('id', id).eq('user_id', ctx.userId);
  if (state !== null) q = q.eq('upload_state', state);
  const o = await send(ctx, q.select('id'));
  return o.ok ? ok(rowsOf(o.data).length > 0) : fail(o);
}

export async function markRowUploaded(
  ctx: FilesCtx,
  kind: StoredFileKind,
  id: string,
): Promise<Result<boolean>> {
  const o = await send(
    ctx,
    ctx.client
      .from(TABLE_OF_KIND[kind])
      .update({ upload_state: 'uploaded' })
      .eq('id', id)
      .eq('user_id', ctx.userId)
      .eq('upload_state', 'reserved')
      .select('id'),
  );
  return o.ok ? ok(rowsOf(o.data).length > 0) : fail(o);
}

/** Pages through one folder and hands each listed entry to `visit`. Stops at the first failure. */
async function pageFolder(
  ctx: FilesCtx,
  kind: StoredFileKind,
  folder: string,
  visit: (name: string, isFolder: boolean, createdAt: string | null) => boolean,
): Promise<Result<void>> {
  const bucket = ctx.storage.from(BUCKET_OF_KIND[kind]);
  for (let offset = 0; ; offset += PAGE) {
    const o = await sendStorage(
      ctx,
      bucket.list(folder, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
    );
    if (!o.ok) return fail(o);
    const entries = o.data ?? [];
    for (const e of entries) {
      if (visit(e.name, e.id === null, e.created_at ?? e.updated_at)) return ok(undefined);
    }
    if (entries.length < PAGE) return ok(undefined);
  }
}

const MAX_DEPTH = 3;

function createdAtOf(value: string | null): number | null {
  if (value === null) return null;
  try {
    return timestampToMs(readSink('source_files'), 'created_at', value);
  } catch {
    return null;
  }
}

export async function listOwnObjects(
  ctx: FilesCtx,
  kind: StoredFileKind,
  segments: readonly string[] = [],
): Promise<Result<ObjectListing>> {
  const objects: StoredObject[] = [];
  let ignored = 0;
  const walk = async (path: readonly string[], depth: number): Promise<Result<void>> => {
    const folder = guarded(() => ownFolder(ctx.userId, ...path));
    if (!folder.ok) return folder;
    const subfolders: string[] = [];
    const page = await pageFolder(ctx, kind, folder.value, (name, isFolder, created) => {
      const full = `${folder.value}/${name}`;
      try {
        assertOwnPath(ctx.userId, full);
      } catch {
        ignored += 1; // hostile or odd entry: never acted on
        return false;
      }
      if (isFolder) {
        if (depth < MAX_DEPTH) subfolders.push(name);
        else ignored += 1;
      } else {
        objects.push({ path: full, createdAt: createdAtOf(created) });
      }
      return false;
    });
    if (!page.ok) return page;
    for (const name of subfolders) {
      const r = await walk([...path, name], depth + 1);
      if (!r.ok) return r;
    }
    return ok(undefined);
  };
  const done = await walk(segments, 1);
  return done.ok ? ok({ objects, ignored }) : done;
}

export async function ownObjectExists(
  ctx: FilesCtx,
  kind: StoredFileKind,
  path: string,
): Promise<Result<boolean>> {
  const folder = guarded(() => parentFolder(ctx.userId, path));
  if (!folder.ok) return folder;
  const name = path.slice(folder.value.length + 1);
  let found = false;
  const r = await pageFolder(ctx, kind, folder.value, (entry, isFolder) => {
    if (entry === name && !isFolder) {
      found = true;
      return true;
    }
    return false;
  });
  return r.ok ? ok(found) : r;
}

/**
 * Removes one of the caller's own objects and confirms it is gone. Storage answers a removal of a
 * hidden or missing object with success and an empty list, so the answer alone proves nothing: the
 * folder is listed again. Returns false when the object is still there.
 */
export async function removeOwnObject(
  ctx: FilesCtx,
  kind: StoredFileKind,
  path: string,
): Promise<Result<boolean>> {
  const checked = guarded(() => assertOwnPath(ctx.userId, path));
  if (!checked.ok) return checked;
  const o = await sendStorage(ctx, ctx.storage.from(BUCKET_OF_KIND[kind]).remove([path]));
  if (!o.ok) return fail(o);
  if ((o.data ?? []).some((r) => r.name === path)) return ok(true);
  const still = await ownObjectExists(ctx, kind, path);
  return still.ok ? ok(!still.value) : still;
}

/**
 * A copy of the context that also remembers whether any call was answered as `capacity`, and of
 * which kind. A `space` answer outranks `service` (as in the capacity store); a capacity answer
 * without a kind counts as `service`.
 */
export function tracked(ctx: FilesCtx): {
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

export function createStoredFilesGateway(ctx: FilesCtx): StoredFilesGateway {
  return {
    listRows: (kind) => selectOwnRows(ctx, kind, (q) => q),
    listObjects: (kind) => listOwnObjects(ctx, kind),
    findRowByPath: (kind, path) => selectOneOwnRow(ctx, kind, 'storage_path', path),
    findRowById: (kind, id) => selectOneOwnRow(ctx, kind, 'id', id),
    objectExists: (kind, path) => ownObjectExists(ctx, kind, path),
    deleteRow: (kind, id, state) => deleteOwnRow(ctx, kind, id, state),
    markUploaded: (kind, id) => markRowUploaded(ctx, kind, id),
    removeObject: (kind, path) => removeOwnObject(ctx, kind, path),
  };
}
