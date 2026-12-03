import { createInMemoryRepositories } from '../adapters/memory/memoryRepositories';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import type { CloudServices } from '../services/cloud/CloudServices';
import { createSessionOverlayRepositories } from '../services/worlds/sessionOverlay';
import type { LocalDataService } from '../services/localData';
import type { RepositorySet } from '../services/repositories';
import { createCapacityStore, capacityActions, type CapacityState } from './capacity';
import { createProvenanceStore } from './provenance';
import { createScenarioStore } from './scenario';
import { sessionUserId, type SessionState } from './session';
import type { Listener, ReadableStore, Store } from './store';
import { createSyncStore } from './sync';
import { createViewStore } from './view';
import { createWalletStore } from './wallet';
import { createWorldStore, worldActions } from './world';

/**
 * Where saved provenance records live, so the UI words a save truthfully: `cloud` (the cloud
 * repository confirmed it), `device` (the user's database on this device) or `session` (memory
 * only, lost on logout or reload).
 */
export type ProvenanceStorage = 'cloud' | 'device' | 'session';

/** Stores that exist only while a user is signed in. */
export interface ProtectedStores {
  readonly userId: string;
  /**
   * Repositories of this signed-in user. With a local data service they are backed by the user's
   * database (created on the first write, never by a session alone). Without one, or when the
   * browser cannot store data, they are in-memory: data lives only for this bundle and is dropped
   * on logout or user change. Cloud storage arrives with P16.7.
   */
  readonly repositories: RepositorySet;
  /** Where `repositories.provenance` keeps records. */
  readonly provenanceStorage: ProvenanceStorage;
  /** Cloud file services. `null` only without a cloud backend (unit tests). */
  readonly cloud: CloudServices | null;
  /** Lists the cloud worlds again into the world store. `null` only without a cloud backend (unit tests). */
  readonly reloadCloudWorlds: (() => Promise<boolean>) | null;
  /** Whether the shared platform refused a write as full or restricted (R-14.7). Inert without a cloud backend (unit tests). */
  readonly capacity: Store<CapacityState>;
  readonly world: ReturnType<typeof createWorldStore>;
  readonly scenario: ReturnType<typeof createScenarioStore>;
  readonly view: ReturnType<typeof createViewStore>;
  readonly provenance: ReturnType<typeof createProvenanceStore>;
  readonly wallet: ReturnType<typeof createWalletStore>;
  readonly sync: ReturnType<typeof createSyncStore>;
  /** Destroys every member store so late async writes are dropped. */
  destroy: () => void;
}

export function createProtectedStores(
  userId: string,
  repositories: RepositorySet = createInMemoryRepositories(),
  onDestroy?: () => void,
  extras: {
    readonly cloud?: CloudServices;
    readonly reloadCloudWorlds?: () => Promise<boolean>;
    readonly capacity?: Store<CapacityState>;
    readonly provenanceStorage?: ProvenanceStorage;
  } = {},
): ProtectedStores {
  const cloud = extras.cloud ?? null;
  const reloadCloudWorlds = extras.reloadCloudWorlds ?? null;
  const capacity = extras.capacity ?? createCapacityStore();
  const provenanceStorage = extras.provenanceStorage ?? 'session';
  const world = createWorldStore();
  const scenario = createScenarioStore();
  const view = createViewStore();
  const provenance = createProvenanceStore();
  const wallet = createWalletStore();
  const sync = createSyncStore();
  const members: readonly { destroy: () => void }[] = [
    world,
    scenario,
    view,
    provenance,
    wallet,
    sync,
    capacity,
  ];
  return {
    userId,
    repositories,
    provenanceStorage,
    cloud,
    reloadCloudWorlds,
    capacity,
    world,
    scenario,
    view,
    provenance,
    wallet,
    sync,
    destroy() {
      // Wallet state is cleared explicitly before the stores stop accepting writes.
      wallet.reset();
      for (const store of members) store.destroy();
      onDestroy?.();
    },
  };
}

/**
 * Creates the bundle of a user whose data is kept in the user's local database, and lists the
 * worlds already stored there (local drafts) into the world store. Listing creates nothing.
 */
export function createPersistentStores(
  userId: string,
  localData: LocalDataService,
): ProtectedStores {
  const repositories = localData.repositoriesFor(userId);
  const stores = createProtectedStores(
    userId,
    repositories ?? undefined,
    repositories
      ? () => {
          localData.releaseRepositories(repositories);
        }
      : undefined,
    { provenanceStorage: repositories ? 'device' : 'session' },
  );
  if (repositories) void listLocalWorlds(stores);
  return stores;
}

/**
 * Creates the bundle of a user whose worlds are written through to the cloud (stage 2, design 5.12;
 * `docs/cloud-mode.md`). The sample stays in a session-only set until it is copied to the account.
 * Nothing is kept on this device and nothing is queued: a failed save is reported to the caller.
 */
export function createCloudStores(userId: string, backend: CloudBackend): ProtectedStores {
  const capacity = createCapacityStore();
  const cloud = backend.forUser(userId, {
    onCloudError: (classification) => {
      if (classification.class === 'capacity') {
        capacityActions.report(capacity, classification.capacityKind ?? 'service');
      }
    },
  });
  const repositories = createSessionOverlayRepositories(
    createInMemoryRepositories(),
    cloud.repositories,
  );
  // `stores` is assigned below, before the first call can run.
  let stores: ProtectedStores | null = null;
  const reload = async (): Promise<boolean> => {
    if (!stores) return false;
    const target = stores;
    worldActions.setStatus(target.world, 'loading');
    const result = await cloud.services.worlds.listWorlds();
    if (!result.ok) {
      worldActions.setStatus(target.world, 'error');
      return false;
    }
    worldActions.mergeWorlds(
      target.world,
      result.value.map((summary) => ({ summary, location: 'cloud-synced' as const })),
    );
    worldActions.setStatus(target.world, 'ready');
    return true;
  };
  stores = createProtectedStores(userId, repositories, undefined, {
    cloud: cloud.services,
    reloadCloudWorlds: reload,
    capacity,
    provenanceStorage: 'cloud',
  });
  void reload();
  return stores;
}

async function listLocalWorlds(stores: ProtectedStores): Promise<void> {
  const result = await stores.repositories.worlds.listWorlds();
  if (!result.ok) return;
  worldActions.mergeWorlds(
    stores.world,
    result.value
      .filter((summary) => typeof summary.name === 'string' && summary.name !== '')
      .map((summary) => ({ summary, location: 'local-draft' })),
  );
}

export interface ProtectedStoresManager {
  start: () => void;
  stop: () => void;
  getSnapshot: () => ProtectedStores | null;
  /**
   * Replaces the bundle of the current user by a new empty one (after "Clear local data"), so
   * nothing held in memory outlives the deleted cache. Does nothing without a user.
   */
  reset: () => void;
  subscribe: (listener: Listener) => () => void;
}

export function createProtectedStoresManager(
  session: ReadableStore<SessionState>,
  factory: (userId: string) => ProtectedStores = createProtectedStores,
): ProtectedStoresManager {
  let bundle: ProtectedStores | null = null;
  let unsubscribeSession: (() => void) | null = null;
  const listeners = new Set<Listener>();

  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const sync = (): void => {
    const userId = sessionUserId(session.getState());
    if ((bundle?.userId ?? null) === userId) return;
    const old = bundle;
    bundle = userId === null ? null : factory(userId);
    old?.destroy();
    emit();
  };

  return {
    start() {
      if (unsubscribeSession) return;
      unsubscribeSession = session.subscribe(sync);
      sync();
    },
    stop() {
      unsubscribeSession?.();
      unsubscribeSession = null;
      if (bundle) {
        bundle.destroy();
        bundle = null;
        emit();
      }
    },
    getSnapshot: () => bundle,
    reset() {
      if (!unsubscribeSession || !bundle) return;
      const old = bundle;
      bundle = factory(old.userId);
      old.destroy();
      emit();
    },
    subscribe(listener) {
      const entry: Listener = () => {
        listener();
      };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
  };
}
