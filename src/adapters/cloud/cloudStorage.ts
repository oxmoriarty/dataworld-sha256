/**
 * The narrow slice of the Supabase Storage API that the cloud file code uses (design 4.4, 5.11).
 * Like `CloudClient`, it lets tests pass a fake (`src/testing/fakeStorage.ts`); the real client is
 * passed in as `{ from: (bucket) => sdk.storage.from(bucket) }`, and `cloudClient.types.test.ts`
 * checks at compile time that the SDK provides these methods.
 *
 * Every call resolves to `{ data, error }` and never rejects for a Storage failure (supabase-js
 * behaviour). `remove` reports success for an object that does not exist or that a policy hides,
 * so a caller must read the returned list (or list the folder again) to know what was removed.
 */

export type BucketName = 'source-csv' | 'backups';

/** The shape of a Storage SDK error that the classifier reads (`StorageApiError`). */
export interface StorageFailure {
  readonly name?: string;
  readonly message: string;
  readonly status?: number;
  readonly statusCode?: string;
  readonly code?: string;
}

/** One entry of `list()`: a file (`id` is set) or a folder (`id` is null). */
export interface StorageEntry {
  readonly name: string;
  readonly id: string | null;
  readonly created_at: string | null;
  readonly updated_at: string | null;
  readonly metadata: { readonly size?: number } | null;
}

export interface StorageBucket {
  upload(
    path: string,
    body: Blob,
    options: { readonly contentType: string; readonly upsert: false },
  ): PromiseLike<{ readonly data: unknown; readonly error: StorageFailure | null }>;
  download(
    path: string,
  ): PromiseLike<{ readonly data: Blob | null; readonly error: StorageFailure | null }>;
  remove(paths: string[]): PromiseLike<{
    readonly data: readonly { readonly name: string }[] | null;
    readonly error: StorageFailure | null;
  }>;
  list(
    path: string,
    options: {
      readonly limit: number;
      readonly offset: number;
      readonly sortBy: { readonly column: 'name'; readonly order: 'asc' };
    },
  ): PromiseLike<{
    readonly data: readonly StorageEntry[] | null;
    readonly error: StorageFailure | null;
  }>;
}

export interface CloudStorage {
  from(bucket: BucketName): StorageBucket;
}
