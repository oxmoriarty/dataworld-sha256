import { createInMemoryRepositories } from '../adapters/memory/memoryRepositories';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import type { CloudServices } from '../services/cloud/CloudServices';
import { createCacheThroughRepositories } from '../services/sync/cacheThrough';
import { createSessionOverlayRepositories } from '../services/worlds/sessionOverlay';
import type { LocalDataService } from '../services/localData';
import type { LocalSyncStore } from '../services/sync/ports';
import { withChangeNotice } from '../services/sync/changeNotice';
import { discardDeletedWorld } from '../services/sync/deletedInCloud';
import {
  listRevisionConflicts,
  loadConflictView,
  resolveRevisionConflict,
  type ConflictChoice,
  type ConflictView,
  type ResolveResult,
} from '../services/sync/conflicts';
import {
  discardOperation,
  listIssues,
  planDiscard,
  retryAll,
  retryOperation,
  type DiscardPlan,
  type OperationIssue,
} from '../services/sync/resolution';
import type { RepositorySet } from '../services/repositories';
import { createCapacityStore, capacityActions, type CapacityState } from './capacity';
import { createProvenanceStore } from './provenance';
import { createScenarioStore } from './scenario';
import { sessionUserId, type SessionState } from './session';
import type { Listener, ReadableStore, Store } from './store';
import { createSyncStore } from './sync';
import {
  createSyncController,
  type SyncController,
  type SyncControllerOptions,
} from './syncController';
import { createViewStore } from './view';
import { createWalletStore } from './wallet';
import { createWorldStore, worldActions } from './world';

/**
 * Where saved provenance records live, so the UI words a save truthfully: `cloud` (the cloud
 * repository confirmed it before the call returned), `device-sync` (saved on this device and queued
 * for the account: confirmed only once the queue has been sent), `device` (the user's database on
 * this device, never sent) or `session` (memory only, lost on logout or reload).
 */
export type ProvenanceStorage = 'cloud' | 'device-sync' | 'device' | 'session';

/**
 * What the user can do about the outbox (design 5.5, R-17.5 AC2). Only with device sync. Every call
 * reads the device's own outbox; nothing here sends anything by itself except `retry*`, which
 * queues the operation again and starts a sync.
 */
export interface OutboxActions {
  /** Operations that need the user (failed, blocked, quarantined) and how many wait behind each. */
  readonly issues: () => Promise<readonly OperationIssue[]>;
  /** Retries one operation. Resolves false when it cannot be retried. */
  readonly retry: (seq: number) => Promise<boolean>;
  /** Retries every failed or capacity-blocked operation. Resolves how many were queued again. */
  readonly retryAll: () => Promise<number>;
  /** What discarding the operation would remove, to show before the user confirms. */
  readonly planDiscard: (seq: number) => Promise<DiscardPlan | null>;
  /** Removes the operation and what depends on it, after the user confirmed `planDiscard`. */
  readonly discard: (seq: number) => Promise<void>;
  /**
   * Worlds and scenarios whose changes are held because the account holds another version, with
   * both versions to compare (design 5.4). Empty while the cloud cannot be read.
   */
  readonly conflicts: () => Promise<readonly ConflictView[]>;
  /**
   * Settles one held record: "Keep mine", "Use cloud version" or, for a scenario, "Keep both".
   * `cloudRevision` is the revision shown in the view.
   */
  readonly resolveConflict: (
    seq: number,
    choice: ConflictChoice,
    cloudRevision: number,
  ) => Promise<ResolveResult>;
  /** Stops pushing and pulling until `resume` ("Delete all my data"). */
  readonly pause: () => void;
  readonly resume: () => void;
  /** Removes every queued operation without touching the data (the user asked to delete it all). */
  readonly clearQueue: () => Promise<void>;
}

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
  /**
   * "Sync now": sends the queued changes and pulls the account's. Resolves true when both finished
   * without a problem. `null` when worlds are not kept on the device and synced (unit tests, or a
   * browser that cannot store data).
   */
  readonly syncNow: (() => Promise<boolean>) | null;
  /** Worlds are kept on this device and synced to the account (design 16, item 1). */
  readonly deviceSync: boolean;
  /**
   * Removes a world that was deleted in the cloud from this device, with the operations held for
   * it (design 5.4). `null` without device sync.
   */
  readonly discardDeletedWorld: ((worldId: string) => Promise<void>) | null;
  /** Retry, discard and the like for operations that need attention. `null` without device sync. */
  readonly outbox: OutboxActions | null;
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
    readonly syncNow?: () => Promise<boolean>;
    readonly discardDeletedWorld?: (worldId: string) => Promise<void>;
    readonly outbox?: OutboxActions;
    readonly sync?: ReturnType<typeof createSyncStore>;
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
  const sync = extras.sync ?? createSyncStore();
  const syncNow = extras.syncNow ?? null;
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
    syncNow,
    deviceSync: extras.syncNow !== undefined,
    discardDeletedWorld: extras.discardDeletedWorld ?? null,
    outbox: extras.outbox ?? null,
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

/** What the synced stores need from the page besides the user and the backends. */
export interface SyncEnvironment {
  /** The session user. A controller stops acting as soon as this is not its user. */
  readonly sessionUserId: () => string | null;
  /** `navigator.onLine`. */
  readonly isOnline?: () => boolean;
  /**
   * False after "Clear local data": the device was just emptied on purpose, so the account's worlds
   * are not downloaded again until the user syncs, goes online again or changes something.
   */
  readonly initialSync?: boolean;
  /** Tab coordination (Web Locks, BroadcastChannel). Defaults to the browser's; tests pass fakes. */
  readonly tabs?: SyncControllerOptions['tabs'];
}

/**
 * Creates the bundle of a user whose worlds are kept on this device and synced to the account
 * (design 16, item 1, 5.12 stage 3; `docs/cloud-mode.md`). Writes go to the user's database and
 * queue operations; the controller sends them when online and on "Sync now", then pulls. Reads
 * come from the device. The sample stays in a session-only set until it is copied.
 */
export function createSyncedStores(
  userId: string,
  backend: CloudBackend,
  localData: LocalDataService,
  env: SyncEnvironment,
): ProtectedStores {
  const device = localData.repositoriesFor(userId);
  // Nothing can be stored here (no local data service): keep the write-through of stage 2.
  if (!device) return createCloudStores(userId, backend);
  const isOnline = env.isOnline ?? ((): boolean => globalThis.navigator.onLine);
  const capacity = createCapacityStore();
  const cloud = backend.forUser(userId, {
    onCloudError: (classification) => {
      if (classification.class === 'capacity') {
        capacityActions.report(capacity, classification.capacityKind ?? 'service');
      }
    },
  });
  const life = { destroyed: false, gone: (): boolean => life.destroyed };
  let local: LocalSyncStore | null = null;
  const getLocal = async (create: boolean): Promise<LocalSyncStore | null> => {
    if (life.gone()) return null;
    if (local) return local;
    const found = await localData.syncFor(userId, create);
    if (life.gone()) return null;
    if (found) local = found;
    return found;
  };
  let controller: SyncController | null = null;
  const cached = createCacheThroughRepositories({
    local: device,
    cloud: cloud.repositories,
    sync: getLocal,
    isOnline,
  });
  const repositories = createSessionOverlayRepositories(
    createInMemoryRepositories(),
    withChangeNotice(cached, () => controller?.changed()),
  );
  const syncNow = async (): Promise<boolean> => (await controller?.syncNow()) ?? false;
  const stores = createProtectedStores(
    userId,
    repositories,
    () => {
      life.destroyed = true;
      controller?.stop();
      localData.releaseRepositories(device);
    },
    {
      cloud: cloud.services,
      reloadCloudWorlds: async () => {
        const ok = await syncNow();
        await controller?.refresh();
        return ok;
      },
      syncNow,
      discardDeletedWorld: async (worldId) => {
        const local = await getLocal(false);
        if (local) await discardDeletedWorld(local, worldId);
        await controller?.refresh();
        controller?.announceWrite();
      },
      outbox: {
        async issues() {
          const local = await getLocal(false);
          return local ? listIssues(local) : [];
        },
        async retry(seq) {
          const local = await getLocal(false);
          const done = local ? await retryOperation(local, seq) : false;
          if (done) {
            controller?.announceWrite();
            void controller?.syncNow();
          }
          return done;
        },
        async retryAll() {
          const local = await getLocal(false);
          const count = local ? await retryAll(local) : 0;
          if (count > 0) {
            controller?.announceWrite();
            void controller?.syncNow();
          }
          return count;
        },
        async planDiscard(seq) {
          const local = await getLocal(false);
          return local ? planDiscard(local, seq) : null;
        },
        async discard(seq) {
          const local = await getLocal(false);
          if (local) await discardOperation(local, seq);
          await controller?.refresh();
          controller?.announceWrite();
          void controller?.syncNow();
        },
        async conflicts() {
          const local = await getLocal(false);
          if (!local) return [];
          const views: ConflictView[] = [];
          for (const conflict of await listRevisionConflicts(local)) {
            const view = await loadConflictView(
              { local, device, cloud: cloud.repositories },
              conflict,
            );
            if (view) views.push(view);
          }
          return views;
        },
        async resolveConflict(seq, choice, cloudRevision) {
          const local = await getLocal(false);
          if (!local) return { ok: false, reason: 'unavailable' };
          const result = await resolveRevisionConflict(
            { local, device, cloud: cloud.repositories },
            seq,
            choice,
            cloudRevision,
          );
          await controller?.refresh();
          controller?.announceWrite();
          if (result.ok) void controller?.syncNow();
          return result;
        },
        pause: () => {
          controller?.pause();
        },
        resume: () => {
          controller?.resume();
        },
        async clearQueue() {
          const local = await getLocal(false);
          if (!local) return;
          for (const op of await local.outbox.list()) await local.outbox.remove(op.seq);
          await controller?.refresh();
          controller?.announceWrite();
        },
      },
      capacity,
      provenanceStorage: 'device-sync',
    },
  );
  controller = createSyncController({
    userId,
    getLocal,
    push: cloud.push,
    repositories: cached,
    sessionUserId: env.sessionUserId,
    isOnline,
    sync: stores.sync,
    world: stores.world,
    ...(env.tabs ? { tabs: env.tabs } : {}),
  });
  controller.start({ initialSync: env.initialSync !== false });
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
  /** Creates the bundle that replaces one after "Clear local data". Defaults to `factory`. */
  resetFactory: (userId: string) => ProtectedStores = factory,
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
      bundle = resetFactory(old.userId);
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
