/**
 * Keeps one signed-in user's device and account in step (design 5.3, 5.12 stage 3): pushes the
 * outbox, pulls the cloud into the device cache, and reports the minimal state the UI needs.
 *
 * Triggers (R-17.2): at start (login), when the browser comes back online, when the tab becomes
 * visible after at least 60 seconds hidden, a moment after a local change, and `syncNow` ("Sync
 * now"). The browser's `offline` event shows the offline state at once. Leader election across tabs
 * comes with P17.16: each tab runs its own controller, which is safe because every operation is
 * idempotent.
 *
 * A change made while offline is kept on the device and counted as pending. Nothing here claims a
 * save reached the account: `lastSyncedAt` and an empty queue are the only signs of that.
 */
import type { RepositorySet } from '../services/repositories';
import { pullOnce } from '../services/sync/pull';
import type { CloudPush, LocalSyncStore } from '../services/sync/ports';
import { createSyncRunner, type SyncRunner } from '../services/sync/runner';
import { countQueue, locationOfDeviceWorld } from '../services/sync/status';
import { worldsDeletedInCloud } from '../services/sync/deletedInCloud';
import { removeAbandonedUploads } from '../services/sync/abandonedUploads';
import { syncActions, type SyncState } from './sync';
import { viewOperations } from './syncDiagnostics';
import type { Store } from './store';
import { worldActions, type WorldListItem, type WorldState } from './world';

export interface SyncControllerOptions {
  readonly userId: string;
  /**
   * The device's outbox and cache. With `create` false it is null while the database does not
   * exist (nothing was saved and nothing was downloaded yet); with `create` true the database is
   * created. Null also where nothing can be stored.
   */
  readonly getLocal: (create: boolean) => Promise<LocalSyncStore | null>;
  readonly push: CloudPush;
  /** The repositories the app reads, for listing the worlds on the device. */
  readonly repositories: Pick<RepositorySet, 'worlds'>;
  readonly sessionUserId: () => string | null;
  readonly isOnline: () => boolean;
  readonly sync: Store<SyncState>;
  readonly world: Store<WorldState>;
  readonly now?: () => number;
  /** Delay before a local change is pushed. */
  readonly debounceMs?: number;
}

export interface SyncController {
  /**
   * Pushes, then pulls. Resolves true when both finished without a problem. This is the user's
   * request ("Sync now"): operations waiting for a backoff or a capacity retry are tried now.
   */
  syncNow: () => Promise<boolean>;
  /** Stops pushing and pulling until `resume` (for "Delete all my data"). Waits for nothing. */
  pause: () => void;
  resume: () => void;
  /** A local write happened: update the counts now and push shortly. */
  changed: () => void;
  /** Reads the queue and the device's worlds into the stores. */
  refresh: () => Promise<void>;
  /** `initialSync` false skips the sync at start (after "Clear local data"); later triggers still run. */
  start: (options?: { readonly initialSync?: boolean }) => void;
  stop: () => void;
}

const DEFAULT_DEBOUNCE_MS = 500;
/** How long the tab must have been hidden before becoming visible starts a sync (R-17.2). */
export const VISIBLE_SYNC_AFTER_MS = 60_000;

export function createSyncController(options: SyncControllerOptions): SyncController {
  const { sync, world, isOnline } = options;
  const now = options.now ?? ((): number => Date.now());
  let stopped = false;
  let runner: SyncRunner | null = null;
  let active: Promise<boolean> | null = null;
  let again = false;
  let paused = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Fires when the earliest waiting operation (backoff, capacity retry) may be tried again. */
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const live = (): boolean => !stopped && options.sessionUserId() === options.userId;

  /** The time of a completed sync that had nothing to store, so there was no database to hold it. */
  let syncedWithoutDevice: number | null = null;

  async function refresh(): Promise<void> {
    const local = await options.getLocal(false);
    if (!local || !live()) {
      if (live() && syncedWithoutDevice !== null) {
        syncActions.setSnapshot(sync, {
          pendingOperations: 0,
          attentionOperations: 0,
          lastSyncedAt: syncedWithoutDevice,
          deletedInCloud: [],
          operations: [],
        });
      }
      return;
    }
    const [ops, states, listed, lastSyncedAt, deleted] = await Promise.all([
      local.outbox.list(),
      local.cache.worldStates(),
      options.repositories.worlds.listWorlds(),
      local.cache.lastSynced(),
      worldsDeletedInCloud(local),
    ]);
    if (!live()) return;
    const counts = countQueue(ops);
    syncActions.setSnapshot(sync, {
      pendingOperations: counts.pending,
      attentionOperations: counts.attention,
      lastSyncedAt,
      deletedInCloud: deleted,
      operations: viewOperations(ops, now()),
    });
    if (!listed.ok) return;
    const stateOf = new Map(states.map((s) => [s.id, s]));
    const items: WorldListItem[] = [];
    for (const summary of listed.value) {
      const state = stateOf.get(summary.id);
      // A world the device has no state for is the session-only sample (kept elsewhere).
      if (!state) continue;
      if (typeof summary.name !== 'string' || summary.name === '') continue;
      items.push({ summary, location: locationOfDeviceWorld(state, ops) });
    }
    worldActions.syncDeviceWorlds(world, items);
  }

  function scheduleRetry(at: number | null): void {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (at === null || !live() || paused) return;
    retryTimer = setTimeout(
      () => {
        retryTimer = null;
        void trigger(false);
      },
      Math.max(0, at - now()),
    );
  }

  async function run(manual: boolean): Promise<boolean> {
    if (!live()) return false;
    syncActions.setStatus(sync, 'syncing');
    let local = await options.getLocal(false);
    if (!local) {
      // No database yet: nothing is queued. One is created only when the account has worlds to
      // keep on this device, so a session alone stores nothing.
      const listed = await options.push.repositories.worlds.listWorlds();
      if (!listed.ok || listed.value.length > 0) {
        local = listed.ok ? await options.getLocal(true) : null;
      }
      if (!local) {
        if (live()) {
          if (listed.ok) syncedWithoutDevice = now();
          syncActions.setStatus(
            sync,
            listed.ok ? 'idle' : isOnline() ? 'cloud_unavailable' : 'offline',
          );
        }
        await refresh();
        return listed.ok;
      }
    }
    runner ??= createSyncRunner({
      userId: options.userId,
      sessionUserId: options.sessionUserId,
      local,
      cloud: options.push,
      isOnline,
      now,
      onChange: () => {
        void refresh();
      },
    });
    let ok = false;
    try {
      if (manual) await runner.retryNow();
      const pushed = await runner.run();
      scheduleRetry(pushed.nextAttemptAt);
      if (pushed.status === 'finished') {
        syncActions.setHold(sync, null);
        const pulled = await pullOnce({ local, cloud: options.push, now });
        ok = pulled.status === 'complete' && pushed.stopped === 0;
        if (live()) {
          syncActions.setIntegrity(
            sync,
            pulled.problems
              .filter((p) => p.reason === 'integrity')
              .flatMap((p) => p.ids ?? (p.worldId === '' ? [] : [p.worldId])),
          );
        }
        if (pulled.status === 'complete') {
          await removeAbandonedUploads({ local, cloud: options.push, now });
        }
        if (live()) {
          syncActions.setStatus(
            sync,
            pulled.status === 'cloud_unavailable' ? 'cloud_unavailable' : 'idle',
          );
        }
      } else if (live()) {
        syncActions.setStatus(
          sync,
          pushed.status === 'cloud_unavailable'
            ? 'cloud_unavailable'
            : isOnline()
              ? 'idle'
              : 'offline',
        );
        syncActions.setHold(
          sync,
          pushed.status === 'retrying' || pushed.status === 'auth_required' ? pushed.status : null,
        );
      }
    } catch {
      if (live()) syncActions.setStatus(sync, isOnline() ? 'cloud_unavailable' : 'offline');
    }
    await refresh();
    return ok;
  }

  /** `manual`: the user asked, or the browser came back online, so waits end now. */
  function trigger(manual: boolean): Promise<boolean> {
    if (stopped || paused) return Promise.resolve(false);
    if (active) {
      // A change arrived during a run: run once more when it ends.
      again = true;
      return active;
    }
    active = run(manual).finally(() => {
      active = null;
      if (again && live()) {
        again = false;
        void trigger(false);
      }
      again = false;
    });
    return active;
  }

  const syncNow = (): Promise<boolean> => trigger(true);

  const target = globalThis as Partial<
    Pick<typeof globalThis, 'addEventListener' | 'removeEventListener' | 'document'>
  >;
  const onOnline = (): void => {
    void trigger(true);
  };
  const onOffline = (): void => {
    if (live() && sync.getState().status !== 'syncing') syncActions.setStatus(sync, 'offline');
  };
  let hiddenAt: number | null = null;
  const onVisibility = (): void => {
    const doc = target.document;
    if (!doc || !live()) return;
    if (doc.visibilityState === 'hidden') {
      hiddenAt = now();
      return;
    }
    const wasHiddenFor = hiddenAt === null ? 0 : now() - hiddenAt;
    hiddenAt = null;
    if (wasHiddenFor >= VISIBLE_SYNC_AFTER_MS && isOnline()) void syncNow();
  };

  return {
    syncNow,
    refresh,
    changed() {
      if (stopped) return;
      void refresh();
      if (!isOnline()) {
        syncActions.setStatus(sync, 'offline');
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void trigger(false);
      }, options.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    },
    start(startOptions) {
      target.addEventListener?.('online', onOnline);
      target.addEventListener?.('offline', onOffline);
      target.document?.addEventListener('visibilitychange', onVisibility);
      void refresh().then(() => (startOptions?.initialSync === false ? false : syncNow()));
    },
    pause() {
      paused = true;
      if (timer) clearTimeout(timer);
      timer = null;
      scheduleRetry(null);
    },
    resume() {
      paused = false;
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      scheduleRetry(null);
      target.removeEventListener?.('online', onOnline);
      target.removeEventListener?.('offline', onOffline);
      target.document?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
