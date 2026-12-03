/**
 * What the UI may do with the signed-in user's local data (design 3.5.1 and 5.8, R-16.5 to R-16.7).
 * The UI sees only this interface. The implementation lives in `src/adapters/local` and is the
 * only code that closes, seals or deletes a user database. Nothing here exposes a database
 * handle, a record, a database name or an id of another account.
 */

import type { RepositorySet } from './repositories';
import type { LocalSyncStore } from './sync/ports';

/** Why a purge was not carried out. `failed` leaves the data in place or partly removed. */
export type PurgeRefusal = 'no_session' | 'cloud_unreachable_unconfirmed' | 'blocked' | 'failed';

export type PurgeResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: PurgeRefusal;
      /**
       * Only with `blocked`: another tab still holds the database, so the browser keeps the delete
       * queued. This settles when it ends: `{ ok: true }` once the data is gone, or a failure.
       * It stays pending while the other tab holds its connection. The owner refuses to open the
       * database meanwhile, so nothing in this tab keeps the delete waiting or re-creates it.
       */
      readonly completion?: Promise<PurgeResult>;
    };

export interface LocalDataStatus {
  /** A database for this user exists on this device (found by name, without reading it). */
  readonly exists: boolean;
  /** Unsynced operations in the outbox. Null when the outbox could not be read. */
  readonly pendingOperations: number | null;
  /** Offline, authenticated-offline or the cloud answered with server errors (R-16.5 AC5). */
  readonly cloudUnreachable: boolean;
}

export interface PurgeOptions {
  /**
   * The user explicitly accepted that cached worlds cannot be downloaded again until the cloud
   * returns. Without it a purge is refused while the cloud is unreachable.
   */
  readonly confirmCloudUnreachable?: boolean;
  /** Also delete the `dw-runtime-*` service-worker caches of the app bundles (logout only). */
  readonly clearRuntimeCaches?: boolean;
}

export interface StorageInfo {
  /** Bytes in use by this origin, when the browser reports it. */
  readonly usage: number | null;
  readonly quota: number | null;
  /** True when the browser promised not to evict the data. Null when it cannot say. */
  readonly persisted: boolean | null;
}

export type PersistenceOutcome = 'granted' | 'denied' | 'unsupported';

/** Backup export lives on the Backup & Data page (P18.2). Here the action stays disabled with that reason. */
export type BackupExportCapability =
  | { readonly available: true; readonly run: () => void | Promise<void> }
  | { readonly available: false; readonly reason: string };

export const BACKUP_EXPORT_UNAVAILABLE: BackupExportCapability = {
  available: false,
  reason: 'Backups are exported one world at a time, not from here.',
};

export interface LocalDataService {
  readonly backupExport: BackupExportCapability;
  /**
   * Calls `listener` with the user id when another tab deleted that signed-in user's own database
   * while this tab had it open. Not called for this tab's own purge, for a schema upgrade by
   * another tab, for another user's database, or when the session no longer belongs to the user.
   * Returns a function that removes the listener.
   */
  onClearedElsewhere: (listener: (userId: string) => void) => () => void;
  /** Looks for the user's database by name and counts its outbox. Never creates a database. */
  inspect: (userId: string) => Promise<LocalDataStatus>;
  /**
   * Closes the user's database, then deletes it (design 5.8). Refuses without a session for
   * exactly this user, and while the cloud is unreachable unless `confirmCloudUnreachable`.
   */
  purge: (userId: string, options?: PurgeOptions) => Promise<PurgeResult>;
  /** Closes the user's database and leaves it on disk. The app will not open it again until this user signs in. */
  seal: (userId: string) => Promise<void>;
  /** Another account's database exists on this device. Found from the name list only. */
  hasForeignData: (userId: string) => Promise<boolean>;
  /**
   * Whether this browser can list the databases on this device. Without that, other accounts'
   * data cannot be found or deleted by name (the user's own database still can be found).
   */
  canListOtherAccounts: (userId: string) => Promise<boolean>;
  /** Deletes every other account's database by name, without opening any of them. */
  deleteForeignData: (userId: string) => Promise<PurgeResult>;
  storageInfo: () => Promise<StorageInfo>;
  /** Asks the browser to keep the data (R-16.6 AC1). Never reports success unless granted. */
  requestPersistence: () => Promise<PersistenceOutcome>;
  /**
   * Repositories of this user backed by the user's database, or null where nothing is stored (the
   * caller then keeps its own in-memory ones). Reads never create the database: while it does not
   * exist they answer as an empty store. The first write (a created world, a saved layout, an
   * import in progress) creates it. Every call rejects as `unavailable` once the session no longer
   * belongs to this user.
   */
  repositoriesFor: (userId: string) => RepositorySet | null;
  /**
   * The outbox and the cache of this user's database, for the sync runner and the pull. With
   * `create` false (the default) it answers null while the database does not exist and creates
   * nothing, because a session alone creates no database. With `create` true it opens the database
   * and creates it on first use. Null also where nothing is stored (memory-only fallback, or the
   * session no longer belongs to this user). Never throws.
   */
  syncFor: (userId: string, create?: boolean) => Promise<LocalSyncStore | null>;
  /**
   * Called when the bundle holding these repositories is destroyed. From then on they refuse
   * writes and answer reads empty, without opening or creating any database.
   */
  releaseRepositories: (repositories: RepositorySet) => void;
  /** True when the user's data is written to IndexedDB. False for the memory-only fallback. */
  isPersistent: (userId: string) => Promise<boolean>;
  /** The saved import in progress, or null. Never creates the database. */
  loadImportDraft: (userId: string) => Promise<unknown>;
  /** Saves the import in progress (replacing the earlier one). Resolves false when it was not stored. */
  saveImportDraft: (userId: string, data: unknown) => Promise<boolean>;
  /** Removes the import in progress. Never creates the database. */
  clearImportDraft: (userId: string) => Promise<void>;
}

/** Used where no storage exists (tests and the missing-configuration build): nothing is stored. */
export const inertLocalData: LocalDataService = {
  backupExport: BACKUP_EXPORT_UNAVAILABLE,
  onClearedElsewhere: () => () => undefined,
  inspect: () => Promise.resolve({ exists: false, pendingOperations: 0, cloudUnreachable: false }),
  purge: () => Promise.resolve({ ok: true }),
  seal: () => Promise.resolve(),
  hasForeignData: () => Promise.resolve(false),
  canListOtherAccounts: () => Promise.resolve(true),
  deleteForeignData: () => Promise.resolve({ ok: true }),
  storageInfo: () => Promise.resolve({ usage: null, quota: null, persisted: null }),
  requestPersistence: () => Promise.resolve('unsupported'),
  repositoriesFor: () => null,
  syncFor: () => Promise.resolve(null),
  releaseRepositories: () => undefined,
  isPersistent: () => Promise.resolve(false),
  loadImportDraft: () => Promise.resolve(null),
  saveImportDraft: () => Promise.resolve(false),
  clearImportDraft: () => Promise.resolve(),
};
