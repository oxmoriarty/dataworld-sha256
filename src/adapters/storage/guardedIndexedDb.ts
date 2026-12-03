/**
 * The only module that may touch the raw IndexedDB factory (R-16.2 AC1, R-19.1 AC6).
 * `npm run check:boundaries` rejects `indexedDB` anywhere else under `src/`, and the `idb` package
 * anywhere outside `src/adapters/local/` (which wraps the handle this module opens). Every open and every listing first
 * checks the session store, so no database is created, opened or enumerated before a session
 * exists. The protected stores and the local repositories obtain IndexedDB through here.
 *
 * Deleting a database by name is guarded the same way: it needs a session (the purge runs before
 * the sign-out) and never opens or reads the database. What to seal or purge is decided by
 * `src/adapters/local/localDataOwner.ts`, not here.
 */
import { sessionUserId, type SessionState } from '../../state/session';
import type { ReadableStore } from '../../state/store';
import { userDatabaseName } from '../local/schema';

export class IndexedDbAccessError extends Error {
  constructor() {
    super('IndexedDB is available only while a user is signed in.');
    this.name = 'IndexedDbAccessError';
  }
}

/** Another connection to the database is still open and did not close when asked. */
export class IndexedDbBlockedError extends Error {
  /**
   * Set when a delete was blocked. The browser keeps the delete queued, so this settles when it
   * finally happens (resolves) or fails (rejects). It can stay pending for as long as the other
   * tab holds its connection.
   */
  readonly completion: Promise<void> | undefined;
  constructor(completion?: Promise<void>) {
    super('IndexedDB is busy: another tab still has this database open.');
    this.name = 'IndexedDbBlockedError';
    this.completion = completion;
  }
}

export interface GuardedIndexedDb {
  /** Opens (and creates on first use) a database. Rejects without a session. */
  open: (
    name: string,
    version?: number,
    onUpgrade?: (db: IDBDatabase, event: IDBVersionChangeEvent) => void,
  ) => Promise<IDBDatabase>;
  /** Lists databases. Rejects without a session, and when the browser has no `databases()`. */
  databases: () => Promise<IDBDatabaseInfo[]>;
  /** Whether this browser can list databases. False without a session. Makes no storage call. */
  canListDatabases: () => boolean;
  /**
   * Whether the signed-in user's own database (`dataworld:<userId>`) exists, without creating,
   * upgrading or modifying it. For browsers without `databases()`. Rejects without a session. It
   * takes no name, so it can never look at another user's database or an unrelated one.
   *
   * It opens the name without a version. A database that does not exist would be created, so the
   * `upgradeneeded` event (only a new database fires it with `oldVersion` 0) aborts the creating
   * transaction, and the browser discards the half-made database. An existing database, of any
   * version, opens as it is and is closed again at once.
   */
  ownDatabaseExists: () => Promise<boolean>;
  /** Deletes a database by name without opening it. Rejects without a session. */
  deleteDatabase: (name: string) => Promise<void>;
}

/**
 * `factory` defaults to the browser's IndexedDB and is read lazily, so creating the guard never
 * touches storage. Tests pass a stub.
 */
export function createGuardedIndexedDb(
  session: ReadableStore<SessionState>,
  factory?: () => IDBFactory,
): GuardedIndexedDb {
  const idb = (): IDBFactory => (factory ? factory() : globalThis.indexedDB);
  const assertSession = (): void => {
    if (sessionUserId(session.getState()) === null) throw new IndexedDbAccessError();
  };
  return {
    open(name, version, onUpgrade) {
      return new Promise<IDBDatabase>((resolve, reject) => {
        try {
          assertSession();
          const request = idb().open(name, version);
          let blocked = false;
          // A version change that another tab does not allow would leave this promise pending
          // forever. Reject instead, and close the handle if the open completes later.
          request.onblocked = () => {
            blocked = true;
            reject(new IndexedDbBlockedError());
          };
          request.onupgradeneeded = (event) => {
            onUpgrade?.(request.result, event);
          };
          request.onsuccess = () => {
            if (blocked) request.result.close();
            else resolve(request.result);
          };
          request.onerror = () => {
            reject(request.error ?? new Error('IndexedDB open failed'));
          };
        } catch (error) {
          reject(error instanceof Error ? error : new Error('IndexedDB open failed'));
        }
      });
    },
    databases() {
      try {
        assertSession();
        return idb().databases();
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('IndexedDB failed'));
      }
    },
    canListDatabases() {
      try {
        assertSession();
        return typeof idb().databases === 'function';
      } catch {
        return false;
      }
    },
    ownDatabaseExists() {
      return new Promise<boolean>((resolve, reject) => {
        try {
          assertSession();
          const userId = sessionUserId(session.getState());
          if (userId === null) throw new IndexedDbAccessError();
          const request = idb().open(userDatabaseName(userId));
          let created = false;
          request.onupgradeneeded = (event) => {
            if (event.oldVersion === 0) {
              created = true;
              request.transaction?.abort();
            }
          };
          request.onsuccess = () => {
            request.result.close();
            resolve(!created);
          };
          request.onerror = (event) => {
            // The abort above ends the open with an AbortError. That is the expected "absent".
            event.preventDefault();
            if (created) resolve(false);
            else reject(request.error ?? new Error('IndexedDB probe failed'));
          };
          request.onblocked = () => {
            // Opening without a version change is never blocked. Do not wait on it if it is.
            reject(new IndexedDbBlockedError());
          };
        } catch (error) {
          reject(error instanceof Error ? error : new Error('IndexedDB probe failed'));
        }
      });
    },
    deleteDatabase(name) {
      return new Promise<void>((resolve, reject) => {
        try {
          assertSession();
          const request = idb().deleteDatabase(name);
          let finish: { resolve: () => void; reject: (reason: Error) => void } | null = null;
          const completion = new Promise<void>((done, fail) => {
            finish = { resolve: done, reject: fail };
          });
          completion.catch(() => undefined);
          request.onblocked = () => {
            // Reject now so the caller can tell the user. The delete stays queued in the browser.
            reject(new IndexedDbBlockedError(completion));
          };
          request.onsuccess = () => {
            resolve();
            finish?.resolve();
          };
          request.onerror = () => {
            const failure = request.error ?? new Error('IndexedDB delete failed');
            reject(failure);
            finish?.reject(failure);
          };
        } catch (error) {
          reject(error instanceof Error ? error : new Error('IndexedDB delete failed'));
        }
      });
    },
  };
}
