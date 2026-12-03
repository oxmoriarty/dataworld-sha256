import { createInMemoryRepositories } from '../adapters/memory/memoryRepositories';
import type { RepositorySet } from '../services/repositories';
import { createProvenanceStore } from './provenance';
import { createScenarioStore } from './scenario';
import { sessionUserId, type SessionState } from './session';
import type { Listener, ReadableStore } from './store';
import { createSyncStore } from './sync';
import { createViewStore } from './view';
import { createWalletStore } from './wallet';
import { createWorldStore } from './world';

/** Stores that exist only while a user is signed in. */
export interface ProtectedStores {
  readonly userId: string;
  /**
   * Repositories of this signed-in user. Until P17.3 and P16.7 these are the in-memory ones: data
   * lives only for this bundle (it is dropped on logout or user change) and is not persisted.
   */
  readonly repositories: RepositorySet;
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
): ProtectedStores {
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
  ];
  return {
    userId,
    repositories,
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
    },
  };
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
