/**
 * An in-memory fake of Supabase Storage for the two private buckets, restating
 * `supabase/migrations/0006_storage_buckets_and_policies.sql`. TEST SUPPORT ONLY: it is NOT proof
 * that the real project behaves this way. Nothing here has been compared with a live project
 * (docs/pending-live-checks.md lists what must be). The error shapes are the ones widely reported
 * for Storage (an HTTP status plus a string `statusCode`, for example a policy violation answered
 * with HTTP 400 and `statusCode` '403'); they have not been recorded from this project.
 *
 * What it emulates:
 * - Buckets `source-csv` (10 MB, text/csv, text/plain, application/vnd.ms-excel) and `backups`
 *   (50,000,000 bytes, application/json, application/gzip), both private. A request without a
 *   user has no access.
 * - `upload` (no upsert): allowed only inside the caller's own folder AND when the metadata table
 *   of that bucket holds a row for exactly this path, owned by the caller, still `reserved`
 *   ("reserve then upload"). An existing path answers 409. Size and MIME limits are checked.
 * - `download` and `list`: only the caller's own folder is visible; anything else looks absent.
 * - `remove`: deletes only the caller's own existing objects, and, like the real API, answers
 *   without an error for a path that does not exist or is hidden; the returned list holds only
 *   what was really removed.
 * - `list` returns the direct children of a folder: files (with an id) and sub-folders (id null),
 *   sorted by name, paged by `limit` and `offset`.
 * - Fault injection (`failNext`) for any call, optionally after the change was committed.
 *
 * Not emulated: signed URLs, resumable uploads, transformations, bucket creation, versioning,
 * eventual consistency, request rate limits, and the project-level storage quota (capacity answers
 * are injected with `failNext`).
 */
import type {
  BucketName,
  CloudStorage,
  StorageBucket,
  StorageEntry,
  StorageFailure,
} from '../adapters/cloud/cloudStorage';
import type { FakeSupabase } from './fakeSupabase';

interface BucketDef {
  readonly table: 'source_files' | 'world_backups';
  readonly fileSizeLimit: number;
  readonly mimeTypes: readonly string[];
}

const BUCKETS: Record<BucketName, BucketDef> = {
  'source-csv': {
    table: 'source_files',
    fileSizeLimit: 10485760,
    mimeTypes: ['text/csv', 'text/plain', 'application/vnd.ms-excel'],
  },
  backups: {
    table: 'world_backups',
    fileSizeLimit: 50000000,
    mimeTypes: ['application/json', 'application/gzip'],
  },
};

export interface FakeObject {
  readonly bucket: BucketName;
  readonly path: string;
  readonly size: number;
  readonly mimeType: string;
  /** Milliseconds since the epoch. */
  readonly createdAt: number;
}

type StorageOperation = 'upload' | 'download' | 'remove' | 'list';

export interface StorageFailureSpec {
  readonly bucket?: BucketName;
  readonly operation?: StorageOperation;
  /** Only requests whose path or folder equals this string. */
  readonly path?: string;
  /** How many matching requests fail. Default 1. */
  readonly times?: number;
  readonly error: StorageFailure;
  /** An upload is stored and only then answered with the failure (a response lost on the way back). */
  readonly commit?: boolean;
}

export interface FakeStorageCall {
  readonly user: string | null;
  readonly bucket: BucketName;
  readonly operation: StorageOperation;
  readonly path: string;
  readonly failed: boolean;
}

export interface FakeStorage {
  /** A Storage client that acts as the given user (`null`: the publishable key only). */
  storage(userId: string | null): CloudStorage;
  /** Every stored object of every user. Read only. */
  objects(): readonly FakeObject[];
  /** Back door: an object appears with no policy or metadata check (an orphan from a lost response). */
  put(bucket: BucketName, path: string, body: Blob | string, createdAt?: number): void;
  /** Back door: an object disappears. */
  drop(bucket: BucketName, path: string): void;
  failNext(spec: StorageFailureSpec): void;
  readonly calls: readonly FakeStorageCall[];
  clearCalls(): void;
}

export interface FakeStorageOptions {
  readonly now?: () => number;
}

const apiError = (
  message: string,
  status: number,
  statusCode: string,
  code?: string,
): StorageFailure => ({
  name: 'StorageApiError',
  message,
  status,
  statusCode,
  ...(code === undefined ? {} : { code }),
});

/**
 * supabase-js sends a Blob as a multipart part, and the part's content type is the Blob's own
 * `type`; the `contentType` upload option applies only to other body kinds (storage-js 2.120.0,
 * `uploadOrUpdate`). The fake therefore checks the Blob's type, as the real client would send it.
 */
const mimeOf = (body: Blob): string => (body.type.split(';')[0] ?? '').trim().toLowerCase();

const RLS_VIOLATION = (): StorageFailure =>
  apiError('new row violates row-level security policy', 400, '403', 'Unauthorized');
const NOT_FOUND = (): StorageFailure => apiError('Object not found', 400, '404', 'not_found');

export function createFakeStorage(
  backend: Pick<FakeSupabase, 'rows'>,
  options: FakeStorageOptions = {},
): FakeStorage {
  const clock = options.now ?? (() => Date.now());
  const store = new Map<string, { object: FakeObject; body: Blob }>();
  const failures: { spec: StorageFailureSpec; left: number }[] = [];
  const calls: FakeStorageCall[] = [];
  const key = (bucket: BucketName, path: string): string => `${bucket}\u0001${path}`;

  const folderOf = (path: string): string => path.split('/')[0] ?? '';

  function injected(bucket: BucketName, operation: StorageOperation, path: string) {
    const hit = failures.find(
      (f) =>
        f.left > 0 &&
        (f.spec.bucket === undefined || f.spec.bucket === bucket) &&
        (f.spec.operation === undefined || f.spec.operation === operation) &&
        (f.spec.path === undefined || f.spec.path === path),
    );
    if (hit) hit.left -= 1;
    return hit?.spec;
  }

  function record(
    user: string | null,
    bucket: BucketName,
    operation: StorageOperation,
    path: string,
    failed: boolean,
  ): void {
    calls.push({ user, bucket, operation, path, failed });
  }

  function insertAllowed(user: string | null, bucket: BucketName, path: string): boolean {
    if (user === null || folderOf(path) !== user) return false;
    const def = BUCKETS[bucket];
    return backend
      .rows(def.table)
      .some((r) => r.storage_path === path && r.user_id === user && r.upload_state === 'reserved');
  }

  const bucketApi = (user: string | null, bucket: BucketName): StorageBucket => ({
    upload: (path, body) => {
      const fail = injected(bucket, 'upload', path);
      let error: StorageFailure | null = null;
      const def = BUCKETS[bucket];
      if (!insertAllowed(user, bucket, path)) error = RLS_VIOLATION();
      else if (store.has(key(bucket, path)))
        error = apiError('The resource already exists', 409, '409', 'Duplicate');
      else if (body.size > def.fileSizeLimit) {
        error = apiError(
          'The object exceeded the maximum allowed size',
          413,
          '413',
          'EntityTooLarge',
        );
      } else if (!def.mimeTypes.includes(mimeOf(body))) {
        error = apiError(
          `mime type ${mimeOf(body)} is not supported`,
          415,
          '415',
          'InvalidMimeType',
        );
      }
      if (error === null && (!fail || fail.commit === true)) {
        store.set(key(bucket, path), {
          object: {
            bucket,
            path,
            size: body.size,
            mimeType: mimeOf(body),
            createdAt: Math.trunc(clock()),
          },
          body,
        });
      }
      const result = fail
        ? { data: null, error: fail.error }
        : error
          ? { data: null, error }
          : { data: { path }, error: null };
      record(user, bucket, 'upload', path, result.error !== null);
      return Promise.resolve(result);
    },

    download: (path) => {
      const fail = injected(bucket, 'download', path);
      const entry =
        user !== null && folderOf(path) === user ? store.get(key(bucket, path)) : undefined;
      const result = fail
        ? { data: null, error: fail.error }
        : entry
          ? { data: entry.body, error: null }
          : { data: null, error: NOT_FOUND() };
      record(user, bucket, 'download', path, result.error !== null);
      return Promise.resolve(result);
    },

    remove: (paths) => {
      const first = paths[0] ?? '';
      const fail = injected(bucket, 'remove', first);
      const removed: { name: string }[] = [];
      if (!fail) {
        for (const path of paths) {
          if (user === null || folderOf(path) !== user) continue; // the delete policy hides it
          if (store.delete(key(bucket, path))) removed.push({ name: path });
        }
      }
      const result = fail ? { data: null, error: fail.error } : { data: removed, error: null };
      record(user, bucket, 'remove', paths.join(','), result.error !== null);
      return Promise.resolve(result);
    },

    list: (folder, opts) => {
      const fail = injected(bucket, 'list', folder);
      let entries: StorageEntry[] = [];
      if (!fail && user !== null && (folder === user || folder.startsWith(`${user}/`))) {
        const prefix = `${folder}/`;
        const seen = new Map<string, StorageEntry>();
        for (const { object } of store.values()) {
          if (object.bucket !== bucket || !object.path.startsWith(prefix)) continue;
          const rest = object.path.slice(prefix.length);
          const slash = rest.indexOf('/');
          if (slash === -1) {
            const at = new Date(object.createdAt).toISOString();
            seen.set(rest, {
              name: rest,
              id: `obj-${object.path}`,
              created_at: at,
              updated_at: at,
              metadata: { size: object.size },
            });
          } else {
            const name = rest.slice(0, slash);
            if (!seen.has(name)) {
              seen.set(name, {
                name,
                id: null,
                created_at: null,
                updated_at: null,
                metadata: null,
              });
            }
          }
        }
        entries = [...seen.values()].sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        );
      }
      const page = entries.slice(opts.offset, opts.offset + opts.limit);
      const result = fail ? { data: null, error: fail.error } : { data: page, error: null };
      record(user, bucket, 'list', folder, result.error !== null);
      return Promise.resolve(result);
    },
  });

  return {
    storage: (user) => ({ from: (bucket) => bucketApi(user, bucket) }),
    objects: () => [...store.values()].map((e) => e.object),
    put: (bucket, path, body, createdAt) => {
      const blob = typeof body === 'string' ? new Blob([body]) : body;
      store.set(key(bucket, path), {
        object: {
          bucket,
          path,
          size: blob.size,
          mimeType: 'text/csv',
          createdAt: createdAt ?? Math.trunc(clock()),
        },
        body: blob,
      });
    },
    drop: (bucket, path) => {
      store.delete(key(bucket, path));
    },
    failNext: (spec) => {
      failures.push({ spec, left: spec.times ?? 1 });
    },
    calls,
    clearCalls: () => {
      calls.length = 0;
    },
  };
}
