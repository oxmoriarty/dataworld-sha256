/**
 * Leader election for one user's sync (design 5.12 stage 6, R-17.7 AC1 and AC3).
 *
 * One tab per user and browser holds the exclusive Web Lock `dw-sync-leader:<userId>`. That tab is
 * the leader: it alone pushes and pulls. The other tabs wait in the lock's queue. The browser hands
 * the lock to the next waiter when the holder releases it or its page ends (closed, crashed,
 * discarded), so a dead leader is detected by lock ownership and never by a timestamp.
 *
 * Fallback: where `navigator.locks` is missing (an old browser, an insecure context) or refuses
 * the request, the election cannot work and every tab is its own leader. That is the stage 3
 * behaviour: two tabs may each run a sync. It is safe, because every operation is idempotent
 * (design 5.2), but wasteful, and an operation left `in_progress` by a closed tab is returned to
 * the queue by whichever tab runs next. `mode` tells which case applies.
 */

/** The part of `LockManager` used here, so tests can pass a fake. */
export interface LockManagerLike {
  request(
    name: string,
    options: { readonly mode?: 'exclusive'; readonly signal?: AbortSignal },
    callback: () => Promise<unknown>,
  ): Promise<unknown>;
}

export type LeaderMode = 'locks' | 'unsupported';

export interface LeaderElection {
  /** `unsupported` when every tab acts as leader (see the module comment). */
  readonly mode: LeaderMode;
  isLeader: () => boolean;
  /** Joins the queue for the lock. Calls `onChange(true)` once the lock is held. */
  start: () => void;
  /** Leaves the queue, or releases the lock. Calls `onChange(false)` when this tab was the leader. */
  stop: () => void;
}

export function leaderLockName(userId: string): string {
  return `dw-sync-leader:${userId}`;
}

/** `navigator.locks`, or null where the browser has none. */
export function browserLocks(): LockManagerLike | null {
  const nav = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator;
  const locks = nav?.locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

export function createLeaderElection(options: {
  readonly userId: string;
  /** Defaults to `navigator.locks`. Null selects the fallback. */
  readonly locks?: LockManagerLike | null;
  readonly onChange: (leader: boolean) => void;
}): LeaderElection {
  const locks = options.locks === undefined ? browserLocks() : options.locks;
  let mode: LeaderMode = locks ? 'locks' : 'unsupported';
  let leader = false;
  let started = false;
  let stopped = false;
  let release: (() => void) | null = null;
  const abort = new AbortController();

  const become = (): void => {
    if (leader) return;
    leader = true;
    options.onChange(true);
  };

  return {
    get mode() {
      return mode;
    },
    isLeader: () => leader,
    start() {
      if (started) return;
      started = true;
      if (!locks) {
        become();
        return;
      }
      let request: Promise<unknown>;
      try {
        request = locks.request(
          leaderLockName(options.userId),
          { mode: 'exclusive', signal: abort.signal },
          () => {
            // Granted after `stop` (the abort only cancels a request that still waits): give it back.
            if (stopped) return Promise.resolve();
            become();
            return new Promise<void>((resolve) => {
              release = resolve;
            });
          },
        );
      } catch {
        mode = 'unsupported';
        become();
        return;
      }
      request.then(
        () => {
          // Released by `stop`.
        },
        () => {
          // Aborted by `stop` (no lock was held), or the browser refused the request
          // (SecurityError in an opaque origin): without a lock the tab acts alone.
          if (!abort.signal.aborted && !leader) {
            mode = 'unsupported';
            become();
          }
        },
      );
    },
    stop() {
      const was = leader;
      stopped = true;
      leader = false;
      abort.abort();
      release?.();
      release = null;
      if (was) options.onChange(false);
    },
  };
}
