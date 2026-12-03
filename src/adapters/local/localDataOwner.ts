/**
 * Who owns the local cache (design 3.5.1 and 5.8, R-13.3, R-16.5 to R-16.7).
 *
 * - It holds the one open database of the signed-in user and closes it as soon as the session no
 *   longer belongs to that user (logout, expiry, revocation, password recovery, another user).
 *   Closing is all that happens then: the database stays on disk, sealed, and is neither read nor
 *   deleted. The same user opens it again after signing in, with the data intact.
 * - It deletes a database only in `purge` and `deleteForeignData`, both explicit user actions.
 * - It finds other accounts' databases from the name list only and deletes them by name. A browser
 *   without `indexedDB.databases()` cannot do that, and says so (`canListOtherAccounts`). The
 *   user's own database is still found there, by a probe that never creates anything.
 * - A delete that another tab blocks stays queued in the browser. Until it ends, this tab neither
 *   opens nor writes that database, so it cannot keep the delete waiting or re-create the data.
 * - Nothing is opened before it is needed, so a session alone creates no database.
 */
import { sessionUserId, type SessionState } from '../../state/session';
import type { ReadableStore } from '../../state/store';
import {
  BACKUP_EXPORT_UNAVAILABLE,
  type BackupExportCapability,
  type LocalDataService,
  type PersistenceOutcome,
  type PurgeResult,
  type StorageInfo,
} from '../../services/localData';
import { createGuardedIndexedDb, IndexedDbBlockedError } from '../storage/guardedIndexedDb';
import { createLazyRepositories, disposeLazyRepositories } from './lazyRepositories';
import { countOutbox } from './outbox';
import { openUserDatabase, type UserDatabase } from './openUserDatabase';
import { STORE, userDatabaseName } from './schema';

const DATABASE_PREFIX = 'dataworld:';
const IMPORT_DRAFT_ID = 'current';
const RUNTIME_CACHE_PREFIX = 'dw-runtime-';

/** The part of `navigator.storage` used here, so tests can pass a stub. */
export interface StorageManagerLike {
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
}

export interface LocalDataOwnerOptions {
  readonly session: ReadableStore<SessionState>;
  /** Defaults to the browser's IndexedDB. Tests pass a fake-indexeddb factory. */
  readonly factory?: () => IDBFactory;
  /** Defaults to `navigator.onLine`. */
  readonly isOnline?: () => boolean;
  /** Defaults to `navigator.storage`. */
  readonly storage?: () => StorageManagerLike | undefined;
  /** Deletes the `dw-runtime-*` caches. Defaults to the Cache API of the page. */
  readonly clearRuntimeCaches?: () => Promise<void>;
  readonly backupExport?: BackupExportCapability;
  readonly now?: () => number;
  /**
   * Repositories queue an outbox operation with every write that has to reach the cloud (design
   * 5.2). Turn it on only where a sync runner drains the outbox (the real app).
   */
  readonly outbox?: boolean;
}

export interface LocalDataOwner extends LocalDataService {
  /**
   * The user's open database, opened on first use. Rejects unless the session belongs to exactly
   * this user. The handle is closed when the session ends or changes owner.
   */
  open: (userId: string) => Promise<UserDatabase>;
  /** Starts watching the session. Returns a function that stops watching and closes the database. */
  start: () => () => void;
}

async function deleteRuntimeCaches(): Promise<void> {
  const store = (globalThis as { caches?: CacheStorage }).caches;
  if (!store) return;
  for (const name of await store.keys()) {
    if (name.startsWith(RUNTIME_CACHE_PREFIX)) await store.delete(name);
  }
}

export function createLocalDataOwner(options: LocalDataOwnerOptions): LocalDataOwner {
  const { session } = options;
  const guarded = createGuardedIndexedDb(session, options.factory);
  const isOnline = options.isOnline ?? ((): boolean => globalThis.navigator.onLine);
  const storage =
    options.storage ??
    ((): StorageManagerLike | undefined =>
      (globalThis.navigator as Navigator | undefined)?.storage);

  interface Current {
    readonly userId: string;
    readonly ready: Promise<UserDatabase>;
  }
  let current: Current | null = null;
  /**
   * Databases another tab is deleting. The deletion finishes after our connection closes, so a read
   * that found the name listed would open it and recreate it empty. Reads answer empty until the
   * name is gone. A write (`open`) is a deliberate use and clears the flag.
   */
  const deletedElsewhere = new Set<string>();
  const clearedListeners = new Set<(userId: string) => void>();
  /** Names of databases whose delete is queued behind another tab's connection. */
  const pendingDeletes = new Map<string, Promise<PurgeResult>>();

  /** Closes the open database (waiting for a pending open) and forgets it. Deletes nothing. */
  const closeCurrent = async (): Promise<void> => {
    const old = current;
    current = null;
    if (!old) return;
    try {
      (await old.ready).close();
    } catch {
      // The open failed, so there is no handle to close.
    }
  };

  const open = (userId: string): Promise<UserDatabase> => {
    if (pendingDeletes.has(userDatabaseName(userId))) {
      return Promise.reject(new Error('The local data is being cleared.'));
    }
    deletedElsewhere.delete(userDatabaseName(userId));
    if (current?.userId === userId) return current.ready;
    void closeCurrent();
    const ready = openUserDatabase(userId, {
      session,
      ...(options.factory ? { factory: options.factory } : {}),
      ...(options.now ? { now: options.now } : {}),
      ...(options.outbox ? { outbox: true } : {}),
      onVersionChangeClose: ({ deleted }) => {
        // Another tab deleted or upgraded the database and the browser closed ours. Our own purge
        // closes and forgets the handle first, so it never gets here (`current !== entry`).
        const live = current === entry;
        if (live) current = null;
        // Only a deletion of this signed-in user's own database is reported. An upgrade is not.
        if (live && deleted) deletedElsewhere.add(userDatabaseName(userId));
        if (live && deleted && ownsSession(userId)) {
          for (const listener of [...clearedListeners]) listener(userId);
        }
      },
    });
    const entry: Current = { userId, ready };
    current = entry;
    ready.catch(() => {
      if (current === entry) current = null;
    });
    return ready;
  };

  const cloudUnreachable = (): boolean => {
    const state = session.getState();
    return state.status === 'authenticated-offline' || !isOnline();
  };

  /** Names of every database, or null when the browser cannot list them. */
  const listNames = async (): Promise<string[] | null> => {
    try {
      const list = await guarded.databases();
      return list.flatMap((info) => (info.name === undefined ? [] : [info.name]));
    } catch {
      return null;
    }
  };

  /** The open database, or one that already exists on disk. Null when there is none. Creates nothing. */
  const openIfExists = async (userId: string): Promise<UserDatabase | null> => {
    const name = userDatabaseName(userId);
    if (pendingDeletes.has(name)) return null;
    if (current?.userId === userId) return current.ready;
    if (!ownsSession(userId)) return null;
    const names = await listNames();
    if (deletedElsewhere.has(name)) {
      if (names !== null && !names.includes(name)) deletedElsewhere.delete(name);
      return null;
    }
    if (names !== null) return names.includes(name) ? open(userId) : null;
    // No name list in this browser: ask for this user's own database only, creating nothing.
    return (await ownExists()) === true ? open(userId) : null;
  };

  /** True or false for the user's own database, or null when even the probe failed. */
  const ownExists = async (): Promise<boolean | null> => {
    try {
      return await guarded.ownDatabaseExists();
    } catch {
      return null;
    }
  };

  const deleteNamed = async (name: string): Promise<PurgeResult> => {
    const queued = pendingDeletes.get(name);
    if (queued) return { ok: false, reason: 'blocked', completion: queued };
    try {
      await guarded.deleteDatabase(name);
      return { ok: true };
    } catch (error) {
      if (error instanceof IndexedDbBlockedError) {
        const completion = (error.completion ?? Promise.reject(new Error('unknown'))).then(
          (): PurgeResult => ({ ok: true }),
          (): PurgeResult => ({ ok: false, reason: 'failed' }),
        );
        pendingDeletes.set(name, completion);
        void completion.then(() => {
          pendingDeletes.delete(name);
        });
        return { ok: false, reason: 'blocked', completion };
      }
      return { ok: false, reason: 'failed' };
    }
  };

  const ownsSession = (userId: string): boolean =>
    userId !== '' && sessionUserId(session.getState()) === userId;

  return {
    backupExport: options.backupExport ?? BACKUP_EXPORT_UNAVAILABLE,
    open,

    onClearedElsewhere(listener) {
      clearedListeners.add(listener);
      return () => {
        clearedListeners.delete(listener);
      };
    },

    start() {
      const sync = (): void => {
        if (current && sessionUserId(session.getState()) !== current.userId) void closeCurrent();
      };
      const unsubscribe = session.subscribe(sync);
      return () => {
        unsubscribe();
        void closeCurrent();
      };
    },

    async inspect(userId) {
      const unreachable = cloudUnreachable();
      if (!ownsSession(userId)) {
        return { exists: false, pendingOperations: 0, cloudUnreachable: unreachable };
      }
      if (pendingDeletes.has(userDatabaseName(userId))) {
        return { exists: false, pendingOperations: 0, cloudUnreachable: unreachable };
      }
      const names = await listNames();
      // Without a name list, probe this user's own database (nothing is created). Only if that
      // fails too is it unknown whether a database exists. Opening would create one, so report it
      // as present with an unreadable outbox (warned about) and open nothing.
      const found = names === null ? await ownExists() : names.includes(userDatabaseName(userId));
      if (found === null) {
        return { exists: true, pendingOperations: null, cloudUnreachable: unreachable };
      }
      const exists = found;
      if (!exists) return { exists: false, pendingOperations: 0, cloudUnreachable: unreachable };
      try {
        const database = await open(userId);
        const pending = database.kind === 'indexeddb' ? await countOutbox(database.db) : null;
        return { exists: true, pendingOperations: pending, cloudUnreachable: unreachable };
      } catch {
        return { exists: true, pendingOperations: null, cloudUnreachable: unreachable };
      }
    },

    async purge(userId, purgeOptions = {}) {
      if (!ownsSession(userId)) return { ok: false, reason: 'no_session' };
      if (cloudUnreachable() && purgeOptions.confirmCloudUnreachable !== true) {
        return { ok: false, reason: 'cloud_unreachable_unconfirmed' };
      }
      // Close first, then delete (design 5.8). Closing also lets the delete finish at once.
      await closeCurrent();
      const result = await deleteNamed(userDatabaseName(userId));
      if (result.ok && purgeOptions.clearRuntimeCaches === true) {
        try {
          await (options.clearRuntimeCaches ?? deleteRuntimeCaches)();
        } catch {
          // The caches hold only public application files. A failure must not undo the purge.
        }
      }
      return result;
    },

    async seal(userId) {
      if (current?.userId === userId) await closeCurrent();
    },

    async hasForeignData(userId) {
      if (!ownsSession(userId)) return false;
      const own = userDatabaseName(userId);
      const names = await listNames();
      return (names ?? []).some((name) => name.startsWith(DATABASE_PREFIX) && name !== own);
    },

    canListOtherAccounts(userId) {
      if (!ownsSession(userId)) return Promise.resolve(true);
      // Unlistable means the API is absent. A transient failure of databases() is not that.
      return Promise.resolve(guarded.canListDatabases());
    },

    async deleteForeignData(userId) {
      if (!ownsSession(userId)) return { ok: false, reason: 'no_session' };
      const own = userDatabaseName(userId);
      const names = await listNames();
      if (names === null) return { ok: false, reason: 'failed' };
      let failure: PurgeResult = { ok: true };
      for (const name of names) {
        if (!name.startsWith(DATABASE_PREFIX) || name === own) continue;
        const result = await deleteNamed(name);
        if (!result.ok) failure = result;
      }
      return failure;
    },

    repositoriesFor: (userId) =>
      createLazyRepositories((create) => (create ? open(userId) : openIfExists(userId))),

    async syncFor(userId, create = false) {
      try {
        const database = create ? await open(userId) : await openIfExists(userId);
        return database?.kind === 'indexeddb' ? database.sync : null;
      } catch {
        return null;
      }
    },

    releaseRepositories: disposeLazyRepositories,

    async isPersistent(userId) {
      try {
        return (await openIfExists(userId))?.kind === 'indexeddb';
      } catch {
        return false;
      }
    },

    async loadImportDraft(userId) {
      try {
        const database = await openIfExists(userId);
        if (database?.kind !== 'indexeddb') return null;
        const record = (await database.db.get(STORE.importDraft, IMPORT_DRAFT_ID)) as
          { data?: unknown } | undefined;
        return record?.data ?? null;
      } catch {
        return null;
      }
    },

    async saveImportDraft(userId, data) {
      try {
        const database = await open(userId);
        if (database.kind !== 'indexeddb') return false;
        await database.db.put(STORE.importDraft, {
          id: IMPORT_DRAFT_ID,
          savedAt: (options.now ?? Date.now)(),
          data,
        });
        return true;
      } catch {
        return false;
      }
    },

    async clearImportDraft(userId) {
      try {
        const database = await openIfExists(userId);
        if (database?.kind === 'indexeddb')
          await database.db.delete(STORE.importDraft, IMPORT_DRAFT_ID);
      } catch {
        // Nothing to clear when the database cannot be read.
      }
    },

    async storageInfo(): Promise<StorageInfo> {
      const manager = storage();
      let usage: number | null = null;
      let quota: number | null = null;
      let persisted: boolean | null = null;
      try {
        const estimate = await manager?.estimate?.();
        usage = estimate?.usage ?? null;
        quota = estimate?.quota ?? null;
        persisted = (await manager?.persisted?.()) ?? null;
      } catch {
        // Report what is known.
      }
      return { usage, quota, persisted };
    },

    async requestPersistence(): Promise<PersistenceOutcome> {
      const manager = storage();
      if (!manager?.persist) return 'unsupported';
      try {
        return (await manager.persist()) ? 'granted' : 'denied';
      } catch {
        return 'denied';
      }
    },
  };
}
