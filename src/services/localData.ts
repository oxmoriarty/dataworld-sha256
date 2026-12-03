/**
 * What the UI may do with the signed-in user's local data (design 3.5.1 and 5.8, R-16.5 to R-16.7).
 * The UI sees only this interface. The implementation lives in `src/adapters/local` and is the
 * only code that closes, seals or deletes a user database. Nothing here exposes a database
 * handle, a record, a database name or an id of another account.
 */

/** Why a purge was not carried out. `failed` leaves the data in place or partly removed. */
export type PurgeRefusal = 'no_session' | 'cloud_unreachable_unconfirmed' | 'blocked' | 'failed';

export type PurgeResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: PurgeRefusal };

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

/** Backup export arrives with P18. Until then the UI shows the action disabled with the reason. */
export type BackupExportCapability =
  | { readonly available: true; readonly run: () => void | Promise<void> }
  | { readonly available: false; readonly reason: string };

export const BACKUP_EXPORT_UNAVAILABLE: BackupExportCapability = {
  available: false,
  reason: 'Backup export is not available in this version yet.',
};

export interface LocalDataService {
  readonly backupExport: BackupExportCapability;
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
  /** Deletes every other account's database by name, without opening any of them. */
  deleteForeignData: (userId: string) => Promise<PurgeResult>;
  storageInfo: () => Promise<StorageInfo>;
  /** Asks the browser to keep the data (R-16.6 AC1). Never reports success unless granted. */
  requestPersistence: () => Promise<PersistenceOutcome>;
}

/** Used where no storage exists (tests and the missing-configuration build): nothing is stored. */
export const inertLocalData: LocalDataService = {
  backupExport: BACKUP_EXPORT_UNAVAILABLE,
  inspect: () => Promise.resolve({ exists: false, pendingOperations: 0, cloudUnreachable: false }),
  purge: () => Promise.resolve({ ok: true }),
  seal: () => Promise.resolve(),
  hasForeignData: () => Promise.resolve(false),
  deleteForeignData: () => Promise.resolve({ ok: true }),
  storageInfo: () => Promise.resolve({ usage: null, quota: null, persisted: null }),
  requestPersistence: () => Promise.resolve('unsupported'),
};
