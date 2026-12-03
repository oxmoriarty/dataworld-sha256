/**
 * `openUserDatabase(userId)`: the only way to obtain a user's local database (design 3.5.1,
 * R-16.2). It requires a session of `authenticated` or `authenticated-offline` for that exact
 * user id, then opens `dataworld:<userId>` through the guarded opener (the only module that
 * touches the raw IndexedDB factory) and wraps the handle with `idb`.
 *
 * - Another user's id, or no session, throws `UserDatabaseAccessError` before any storage call,
 *   so no database is created or opened.
 * - A database written by a newer app throws `SchemaTooNewError`. It is neither opened nor
 *   downgraded, so nothing in it can be corrupted.
 * - When IndexedDB is missing or cannot be opened (private mode, quota, blocked), the result is
 *   memory only: repositories that live in this object and are lost with it. The caller can show
 *   that state through `kind: 'memory'`.
 */
import { wrap, type IDBPDatabase } from 'idb';
import type { RepositorySet } from '../../services/repositories';
import { sessionUserId, type SessionState } from '../../state/session';
import type { ReadableStore } from '../../state/store';
import { createInMemoryRepositories } from '../memory/memoryRepositories';
import { createGuardedIndexedDb } from '../storage/guardedIndexedDb';
import type { LocalSyncStore } from '../../services/sync/ports';
import { createLocalRepositories } from './localRepositories';
import { createLocalSyncStore } from './localSyncStore';
import { SCHEMA_VERSION, upgradeSchema, userDatabaseName } from './schema';

export class UserDatabaseAccessError extends Error {
  constructor() {
    super('The local database can be opened only by its signed-in user.');
    this.name = 'UserDatabaseAccessError';
  }
}

export class SchemaTooNewError extends Error {
  constructor() {
    super('The local database was written by a newer version of the app and was left untouched.');
    this.name = 'SchemaTooNewError';
  }
}

export type MemoryOnlyReason = 'unavailable' | 'open_failed';

export interface PersistentUserDatabase {
  readonly kind: 'indexeddb';
  readonly name: string;
  readonly db: IDBPDatabase;
  readonly repositories: RepositorySet;
  /** The outbox and cache bookkeeping of this database, for the sync runner. */
  readonly sync: LocalSyncStore;
  close: () => void;
}

/** Nothing is persisted. The data is lost when this object is dropped. */
export interface MemoryOnlyUserDatabase {
  readonly kind: 'memory';
  readonly reason: MemoryOnlyReason;
  readonly repositories: RepositorySet;
  close: () => void;
}

export type UserDatabase = PersistentUserDatabase | MemoryOnlyUserDatabase;

export interface OpenUserDatabaseOptions {
  readonly session: ReadableStore<SessionState>;
  /** Defaults to the browser's IndexedDB. Tests pass a fake-indexeddb factory. */
  readonly factory?: () => IDBFactory;
  /** Clock for server-assigned `createdAt`. */
  readonly now?: () => number;
  /**
   * Queue an outbox operation with every write that has to reach the cloud (design 5.2). Off by
   * default: only a build that also runs the sync runner turns it on, so nothing piles up unsent.
   */
  readonly outbox?: boolean;
  /**
   * Called when the browser closed this connection because another tab or this one is deleting or
   * upgrading the database (`versionchange`). The handle is unusable afterwards, so the owner
   * forgets it and the next use opens a fresh one. `deleted` is true when the database is being
   * deleted (`newVersion` is null) and false for a schema upgrade by another tab.
   */
  readonly onVersionChangeClose?: (change: { readonly deleted: boolean }) => void;
}

function isVersionError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'VersionError'
  );
}

function memoryOnly(reason: MemoryOnlyReason, now?: () => number): MemoryOnlyUserDatabase {
  return {
    kind: 'memory',
    reason,
    repositories: createInMemoryRepositories(now ? { now } : {}),
    close: () => undefined,
  };
}

export async function openUserDatabase(
  userId: string,
  options: OpenUserDatabaseOptions,
): Promise<UserDatabase> {
  if (userId === '' || sessionUserId(options.session.getState()) !== userId) {
    throw new UserDatabaseAccessError();
  }
  const guarded = createGuardedIndexedDb(options.session, options.factory);
  const name = userDatabaseName(userId);

  let raw: IDBDatabase;
  try {
    if (
      (options.factory
        ? options.factory()
        : (globalThis as { indexedDB?: IDBFactory }).indexedDB) === undefined
    ) {
      return memoryOnly('unavailable', options.now);
    }
    raw = await guarded.open(name, SCHEMA_VERSION, (db, event) => {
      upgradeSchema(db, event.oldVersion);
    });
  } catch (error) {
    if (isVersionError(error)) throw new SchemaTooNewError();
    return memoryOnly('open_failed', options.now);
  }

  raw.onversionchange = (event) => {
    raw.close();
    options.onVersionChangeClose?.({ deleted: event.newVersion === null });
  };
  const db = wrap(raw);
  return {
    kind: 'indexeddb',
    name,
    db,
    repositories: createLocalRepositories(db, {
      ...(options.now ? { now: options.now } : {}),
      ...(options.outbox ? { outbox: { userId } } : {}),
    }),
    sync: createLocalSyncStore(db),
    close: () => {
      db.close();
    },
  };
}
