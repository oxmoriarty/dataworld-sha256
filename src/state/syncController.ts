/**
 * Keeps one signed-in user's device and account in step (design 5.3, 5.12 stage 3): pushes the
 * outbox, pulls the cloud into the device cache, and reports the minimal state the UI needs.
 *
 * Triggers (R-17.2): at start (login), when the browser comes back online, when the tab becomes
 * visible after at least 60 seconds hidden, a moment after a local change, and `syncNow` ("Sync
 * now"). The browser's `offline` event shows the offline state at once.
 *
 * Tabs (design 5.12 stage 6, R-17.7): every tab of a user has a controller, and only the one that
 * holds the user's Web Lock (the leader, `leader.ts`) pushes and pulls. The others are followers:
 * they refresh their view when a message says data changed or a run ended, announce their own
 * writes so the leader pushes them, and send "Sync now" to the leader (`tabChannel.ts`). A follower
 * whose request nobody acknowledges runs the sync itself once, so a frozen leader never leaves the
 * button dead. When the leader's page ends the browser gives the lock to the next tab, which
 * returns abandoned `in_progress` operations to the queue and continues. Without Web Locks every
 * tab acts as leader (`leader.ts`).
 *
 * A change made while offline is kept on the device and counted as pending. Nothing here claims a
 * save reached the account: `lastSyncedAt` and an empty queue are the only signs of that.
 */
import type { RepositorySet } from '../services/repositories';
import { pullOnce } from '../services/sync/pull';
import type { CloudPush, LocalSyncStore } from '../services/sync/ports';
import {
  createLeaderElection,
  type LeaderElection,
  type LockManagerLike,
} from '../services/sync/leader';
import { createSyncRunner, requeueInProgress, type SyncRunner } from '../services/sync/runner';
import {
  openTabChannel,
  type TabChannel,
  type TabChannelLike,
  type TabMessage,
} from '../services/sync/tabChannel';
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
  /** Tab coordination. Defaults to `navigator.locks` and `BroadcastChannel`; tests pass fakes. */
  readonly tabs?: {
    /** Null selects the fallback where every tab acts as leader. */
    readonly locks?: LockManagerLike | null;
    readonly openChannel?: (name: string) => TabChannelLike | null;
    /** How long a follower waits for the leader to acknowledge "Sync now". Default 2 s. */
    readonly ackTimeoutMs?: number;
  };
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
  /** A local write happened: update the counts now, tell the other tabs and push shortly. */
  changed: () => void;
  /** The outbox or cache was changed without a new operation (retry, discard): tell the other tabs. */
  announceWrite: () => void;
  /** True when this tab runs the sync. True before `start` and where Web Locks are missing. */
  isLeader: () => boolean;
  /** Reads the queue and the device's worlds into the stores. */
  refresh: () => Promise<void>;
  /** `initialSync` false skips the sync at start (after "Clear local data"); later triggers still run. */
  start: (options?: { readonly initialSync?: boolean }) => void;
  stop: () => void;
}

const DEFAULT_DEBOUNCE_MS = 500;
const DEFAULT_ACK_TIMEOUT_MS = 2000;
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
  let election: LeaderElection | null = null;
  let channel: TabChannel | null = null;
  let firstLead = true;
  let skipInitialSync = false;
  let requestCounter = 0;
  /** "Sync now" requests this follower sent to the leader and has no answer for yet. */
  const requests = new Map<
    string,
    {
      readonly resolve: (ok: boolean | Promise<boolean>) => void;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();

  /** Before `start` there is no election: the controller acts alone, as a leader would. */
  const leading = (): boolean => election === null || election.isLeader();

  /** `stopped`, read through a call so a check after an `await` is not narrowed away. */
  const halted = (): boolean => stopped;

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

  /** The leader's path: one run at a time, and one more when a change arrived during it. */
  function runShared(manual: boolean): Promise<boolean> {
    if (stopped || paused) return Promise.resolve(false);
    if (active) {
      // A change arrived during a run: run once more when it ends.
      again = true;
      return active;
    }
    const go = async (): Promise<boolean> => {
      try {
        return await run(manual);
      } finally {
        announceSynced();
      }
    };
    active = go().finally(() => {
      active = null;
      if (again && live()) {
        again = false;
        void trigger(false);
      }
      again = false;
    });
    return active;
  }

  /** The leader tells the other tabs a run ended, with the state they show. */
  function announceSynced(): void {
    const { status, hold } = sync.getState();
    channel?.post({ type: 'synced', status: status === 'syncing' ? 'idle' : status, hold });
  }

  /**
   * A follower's request: the leader answers with an acknowledgement at once and with the result
   * when the run ends. With no acknowledgement the follower takes over for this one run.
   */
  function askLeader(manual: boolean): Promise<boolean> {
    if (!channel || stopped || paused) return runShared(manual);
    requestCounter += 1;
    const id = `${now().toString(36)}-${String(requestCounter)}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<boolean>((resolve) => {
      const entry = {
        resolve,
        timer: setTimeout(() => {
          requests.delete(id);
          resolve(runShared(manual));
        }, options.tabs?.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS) as ReturnType<
          typeof setTimeout
        > | null,
      };
      requests.set(id, entry);
      channel?.post({ type: 'sync_request', id, manual });
    });
  }

  /** `manual`: the user asked, or the browser came back online, so waits end now. */
  function trigger(manual: boolean): Promise<boolean> {
    if (stopped || paused) return Promise.resolve(false);
    return leading() ? runShared(manual) : askLeader(manual);
  }

  /** Answers every request still waiting: the leader that took it is gone or this tab stopped. */
  function settleRequests(answer: Promise<boolean> | boolean): void {
    const waiting = [...requests.values()];
    requests.clear();
    for (const entry of waiting) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.resolve(answer);
    }
  }

  /** Reads the messages of the other tabs (see `tabChannel.ts`). */
  function onMessage(message: TabMessage): void {
    if (stopped) return;
    switch (message.type) {
      case 'write':
        void refresh();
        if (leading() && isOnline() && !paused) schedulePush();
        return;
      case 'synced':
        if (!leading() && live()) {
          syncActions.setStatus(sync, isOnline() ? message.status : 'offline');
          syncActions.setHold(sync, message.hold);
        }
        void refresh();
        return;
      case 'session':
        void refresh();
        // Someone signed in again: a leader paused for sign-in tries at once.
        if (leading() && sync.getState().hold === 'auth_required') void trigger(true);
        return;
      case 'sync_request':
        if (!leading()) return;
        channel?.post({ type: 'sync_ack', id: message.id });
        void trigger(message.manual).then((ok) => {
          channel?.post({ type: 'sync_result', id: message.id, ok });
        });
        return;
      case 'sync_ack': {
        const entry = requests.get(message.id);
        if (entry?.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        return;
      }
      case 'sync_result': {
        const entry = requests.get(message.id);
        if (!entry) return;
        requests.delete(message.id);
        if (entry.timer) clearTimeout(entry.timer);
        entry.resolve(message.ok);
        return;
      }
    }
  }

  /** This tab holds the lock now (or has no lock to wait for). */
  async function onLeadershipChange(leader: boolean): Promise<void> {
    if (!leader || halted()) return;
    const first = firstLead;
    firstLead = false;
    // A previous leader may have died in the middle of an operation. The lock shows it is gone,
    // so what it left `in_progress` goes back to the queue. Without locks that cannot be known,
    // and each run returns such operations itself.
    if (election?.mode === 'locks') {
      const local = await options.getLocal(false);
      if (local && live() && !halted()) await requeueInProgress(local.outbox);
    }
    if (halted()) return;
    await refresh();
    if (halted()) return;
    if (requests.size > 0) {
      settleRequests(runShared(true));
    } else if (first ? !skipInitialSync : true) {
      void trigger(first);
    }
  }

  /** Pushes shortly after the last local change. Leader only. */
  function schedulePush(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void trigger(false);
    }, options.debounceMs ?? DEFAULT_DEBOUNCE_MS);
  }

  const syncNow = (): Promise<boolean> => trigger(true);

  const target = globalThis as Partial<
    Pick<typeof globalThis, 'addEventListener' | 'removeEventListener' | 'document'>
  >;
  const onOnline = (): void => {
    // Every tab hears it; the leader's run is the one that matters.
    if (leading()) void trigger(true);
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
    announceWrite() {
      if (!stopped) channel?.post({ type: 'write' });
    },
    isLeader: leading,
    changed() {
      if (stopped) return;
      void refresh();
      channel?.post({ type: 'write' });
      if (!isOnline()) {
        syncActions.setStatus(sync, 'offline');
        return;
      }
      // Followers do not push: the leader got the message and does.
      if (!leading()) return;
      schedulePush();
    },
    start(startOptions) {
      target.addEventListener?.('online', onOnline);
      target.addEventListener?.('offline', onOffline);
      target.document?.addEventListener('visibilitychange', onVisibility);
      skipInitialSync = startOptions?.initialSync === false;
      channel = openTabChannel({
        userId: options.userId,
        onMessage,
        ...(options.tabs?.openChannel ? { openChannel: options.tabs.openChannel } : {}),
      });
      election = createLeaderElection({
        userId: options.userId,
        ...(options.tabs && 'locks' in options.tabs ? { locks: options.tabs.locks ?? null } : {}),
        onChange: (leader) => {
          void onLeadershipChange(leader);
        },
      });
      void refresh();
      channel.post({ type: 'session' });
      election.start();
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
      settleRequests(false);
      // Hand the lock on and say so; the next tab in the queue takes over.
      channel?.post({ type: 'session' });
      election?.stop();
      channel?.close();
      channel = null;
      target.removeEventListener?.('online', onOnline);
      target.removeEventListener?.('offline', onOffline);
      target.document?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
