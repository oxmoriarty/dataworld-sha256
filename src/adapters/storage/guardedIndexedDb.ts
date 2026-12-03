/**
 * The only module that may touch the raw IndexedDB factory (R-16.2 AC1, R-19.1 AC6).
 * `npm run check:boundaries` rejects `indexedDB` anywhere else under `src/`, and the `idb` package
 * anywhere outside `src/adapters/local/` (which wraps the handle this module opens). Every open and every listing first
 * checks the session store, so no database is created, opened or enumerated before a session
 * exists. The protected stores and the local repositories obtain IndexedDB through here.
 *
 * Sealing and purging databases on logout belong to P17.2 and are not done here.
 */
import { sessionUserId, type SessionState } from '../../state/session';
import type { ReadableStore } from '../../state/store';

export class IndexedDbAccessError extends Error {
  constructor() {
    super('IndexedDB is available only while a user is signed in.');
    this.name = 'IndexedDbAccessError';
  }
}

export interface GuardedIndexedDb {
  /** Opens (and creates on first use) a database. Rejects without a session. */
  open: (
    name: string,
    version?: number,
    onUpgrade?: (db: IDBDatabase, event: IDBVersionChangeEvent) => void,
  ) => Promise<IDBDatabase>;
  /** Lists databases. Rejects without a session. */
  databases: () => Promise<IDBDatabaseInfo[]>;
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
          request.onupgradeneeded = (event) => {
            onUpgrade?.(request.result, event);
          };
          request.onsuccess = () => {
            resolve(request.result);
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
  };
}
