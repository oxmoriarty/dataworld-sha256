/**
 * Test wiring for the sync layer: one user's IndexedDB database (fake-indexeddb) with its
 * repositories writing to the outbox, a fake Supabase project, and the runner between them. Tests
 * can open a second device on the same project, or reopen the same database.
 * TEST SUPPORT ONLY.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openUserDatabase, type PersistentUserDatabase } from '../adapters/local/openUserDatabase';
import { createCloudPush } from '../adapters/cloud/cloudRepositories';
import { viemKeccak256 } from '../adapters/chain/keccak';
import type { RepositorySet } from '../services/repositories';
import type { CloudPush, LocalSyncStore } from '../services/sync/ports';
import { createCacheThroughRepositories } from '../services/sync/cacheThrough';
import { pullOnce, type PullSummary } from '../services/sync/pull';
import { createSyncRunner, type SyncRunner } from '../services/sync/runner';
import { createSessionStore, sessionActions, type SessionState } from '../state/session';
import type { Store } from '../state/store';
import { TEST_USER } from './fakeCloud';
import { createFakeStorage, type FakeStorage } from './fakeStorage';
import { createFakeSupabase, type FakeSupabase } from './fakeSupabase';

export interface SyncDevice {
  readonly userId: string;
  readonly session: Store<SessionState>;
  readonly db: PersistentUserDatabase['db'];
  /** Local-first repositories: writes go to the device and queue operations. */
  readonly repositories: RepositorySet;
  readonly local: LocalSyncStore;
  readonly cloud: CloudPush;
  readonly runner: SyncRunner;
  readonly factory: IDBFactory;
  readonly backend: FakeSupabase;
  readonly storage: FakeStorage;
  readonly online: { value: boolean };
  /** Pulls the cloud into this device's cache. */
  pull(): Promise<PullSummary>;
  /** The repositories the app reads through: the device first, the cloud only to fill gaps. */
  readonly cached: RepositorySet;
}

export interface SyncDeviceOptions {
  readonly backend?: FakeSupabase;
  readonly storage?: FakeStorage;
  readonly userId?: string;
  readonly factory?: IDBFactory;
  readonly now?: () => number;
  readonly sessionUserId?: () => string | null;
}

/** A device (one browser profile) of `userId`, signed in, on a fake project. */
export async function createSyncDevice(options: SyncDeviceOptions = {}): Promise<SyncDevice> {
  const userId = options.userId ?? TEST_USER;
  const backend = options.backend ?? createFakeSupabase();
  const factory = options.factory ?? new IDBFactory();
  const session = createSessionStore(sessionActions.authenticated(userId));
  const opened = await openUserDatabase(userId, {
    session,
    factory: () => factory,
    outbox: true,
    ...(options.now ? { now: options.now } : {}),
  });
  if (opened.kind !== 'indexeddb') throw new Error('expected a persistent database');
  const online = { value: true };
  const storage = options.storage ?? createFakeStorage(backend);
  const cloud = createCloudPush({
    client: backend.client(userId),
    storage: storage.storage(userId),
    userId,
    keccak256: viemKeccak256,
    isOnline: () => online.value,
  });
  const runner = createSyncRunner({
    userId,
    sessionUserId: options.sessionUserId ?? (() => userId),
    local: opened.sync,
    cloud,
    isOnline: () => online.value,
    ...(options.now ? { now: options.now } : {}),
  });
  const cached = createCacheThroughRepositories({
    local: opened.repositories,
    cloud: cloud.repositories,
    sync: () => Promise.resolve(opened.sync),
    isOnline: () => online.value,
  });
  return {
    userId,
    session,
    db: opened.db,
    repositories: opened.repositories,
    local: opened.sync,
    cloud,
    runner,
    factory,
    backend,
    storage,
    online,
    cached,
    pull: () =>
      pullOnce({
        local: opened.sync,
        cloud,
        ...(options.now ? { now: options.now } : {}),
      }),
  };
}
