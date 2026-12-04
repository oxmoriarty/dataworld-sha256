/**
 * The single-tab outbox runner with "Sync now" (design 5.3, 5.5, R-17.1, R-17.2, R-17.5). One run
 * takes the next runnable operation, sends it and deletes it on success, until nothing is runnable.
 *
 * - Order: `seq` order, except that an operation waits for the earlier operations it depends on
 *   (`registry.blockerOf`). A failed or blocked operation holds back only its dependants.
 * - Identity: an operation whose `userId` differs from the session user is not run (it is
 *   quarantined, R-17.1 AC4). A run ends as soon as the session user is not the runner's user.
 * - One run at a time per runner. A second `run` call while one is active returns the same run.
 * - Leader election is not here: the controller starts a run only in the tab that holds the user's
 *   Web Lock (`leader.ts`). Where the browser has no Web Locks every tab runs, which idempotent
 *   operations make safe but wasteful.
 * - Failures are classified (design 5.5, `failure.ts`). A failed call never loses the operation:
 *   - `offline`: the operation stays queued; the run ends and waits for the `online` event.
 *   - `cloud_unavailable` (outage, paused project) and `transient`: the operation stays queued
 *     with an exponential backoff (1 s, 2 s, ... 5 minutes, with jitter); the run ends. Neither
 *     touches the session or the device data.
 *   - `unknown`: handled as `transient` three times, then `failed`.
 *   - `auth`: the operation stays queued, the run ends with `auth_required` (the outbox is paused
 *     until the same user signs in again).
 *   - `capacity`: the operation is `blocked` (`capacity`), tried again every 15 minutes or on
 *     request, and at once after any other write succeeded. Independent work goes on.
 *   - A revision conflict (the cloud changed the same world or scenario) is `blocked`
 *     (`revision_conflict`) until the user settles it (`conflicts.ts`).
 *   - `too_large` (the adapter already halved the chunk down to its floor) and `permanent`:
 *     `failed` with a fixed reason. Dependants wait until the user retries or discards it.
 * - A handler that throws is a failed try, never a stuck `in_progress` operation.
 * - A world deletion supersedes the other operations of that world that are still in the queue
 *   (a failing upload no longer stalls the delete behind it).
 */
import { backoffMs, CAPACITY_RETRY_MS, UNKNOWN_ATTEMPTS, type FailureClass } from './failure';
import { pushOperation } from './handlers';
import { LAYOUT_CHANGED_ELSEWHERE } from './layoutReason';
import type { OutboxOperation } from './operations';
import type { CloudPush, LocalSyncStore, OutboxStore } from './ports';
import { blockerOf, malformed } from './registry';

export type RunStatus =
  /** Nothing is left that can run now. Failed, held or waiting operations may remain. */
  | 'finished'
  /** The browser is offline. Nothing was sent. */
  | 'offline'
  /** The cloud could not be reached. The operation that met it stays queued and waits. */
  | 'cloud_unavailable'
  /** The cloud answered with a temporary error. The operation waits and is tried again. */
  | 'retrying'
  /** The cloud refused the session. The outbox is paused until the user signs in again. */
  | 'auth_required'
  /** No session, or the session belongs to someone else. Nothing was sent. */
  | 'no_session';

export interface RunSummary {
  readonly status: RunStatus;
  /** Operations pushed and removed by this run. */
  readonly done: number;
  /** Operations that ended `failed`, `blocked` or `quarantined` in this run. */
  readonly stopped: number;
  /** When the earliest waiting operation may be tried again (backoff, capacity), or null. */
  readonly nextAttemptAt: number | null;
}

export interface RunnerOptions {
  /** The user whose database this runner belongs to. */
  readonly userId: string;
  /** The current session user, read before every operation. */
  readonly sessionUserId: () => string | null;
  readonly local: LocalSyncStore;
  readonly cloud: CloudPush;
  /** Defaults to always online. The cloud adapters report an unreachable cloud on their own. */
  readonly isOnline?: () => boolean;
  readonly now?: () => number;
  /** Jitter source for the backoff, in [0, 1). */
  readonly random?: () => number;
  /** How long an operation blocked by capacity waits before it is tried again. Default 15 minutes. */
  readonly capacityRetryMs?: number;
  /** Called after every operation changed state, so a status display can update. */
  readonly onChange?: () => void;
}

export interface SyncRunner {
  /** Pushes until nothing is runnable. */
  run(): Promise<RunSummary>;
  /**
   * The user asked to try again (or the browser came back online): operations that wait for a
   * backoff or for the 15-minute capacity retry become runnable now. A layout that "changed
   * elsewhere" is merged again (design 5.9: the user reloads, this device's moves go on top of
   * the newest layout). Other `failed` operations are not touched; the user retries them one by one.
   */
  retryNow(): Promise<void>;
}

/**
 * Kinds that outlive their world: the cloud keeps the event or backup row and sets its world to
 * null (`provenance_events.world_id` and `world_backups.world_id`, design 4.2).
 */
const OUTLIVES_WORLD = new Set([
  'event.insert',
  'event.delete',
  'backup.reserve',
  'backup.mark_uploaded',
  'backup.delete',
]);

/**
 * Returns operations left `in_progress` to `queued`. Only the leader calls this: nothing of its own
 * is in flight when a run starts, and the lock shows that the previous leader is gone. A retry is
 * safe because every operation is idempotent (design 5.2). Resolves how many were returned.
 */
export async function requeueInProgress(outbox: OutboxStore): Promise<number> {
  let count = 0;
  for (const op of await outbox.list()) {
    if (op.state !== 'in_progress') continue;
    await outbox.update(op.seq, { state: 'queued' });
    count += 1;
  }
  return count;
}

export function createSyncRunner(options: RunnerOptions): SyncRunner {
  const { userId, local, cloud } = options;
  const isOnline = options.isOnline ?? ((): boolean => true);
  const now = options.now ?? ((): number => Date.now());
  const random = options.random ?? ((): number => Math.random());
  const outbox = local.outbox;
  const probe = cloud.failures;
  let active: Promise<RunSummary> | null = null;

  const changed = (): void => options.onChange?.();

  const mine = (): boolean => options.sessionUserId() === userId;

  const pick = (ops: readonly OutboxOperation[]): OutboxOperation | null => {
    const time = now();
    for (const op of ops) {
      if (op.state !== 'queued' || op.nextAttemptAt > time) continue;
      if (blockerOf(op, ops) === null) return op;
    }
    return null;
  };

  /** Operations of a world that is being deleted are moot: remove them, so the delete can run. */
  async function supersede(ops: readonly OutboxOperation[]): Promise<boolean> {
    let any = false;
    for (const del of ops) {
      if (del.kind !== 'world.delete' || del.state !== 'queued' || del.worldId === null) continue;
      for (const other of ops) {
        if (other.seq >= del.seq || other.worldId !== del.worldId) continue;
        if (other.state === 'quarantined') continue;
        if (OUTLIVES_WORLD.has(other.kind)) {
          const payload = other.payload as { event?: Record<string, unknown> } | null;
          if (other.kind === 'event.insert' && payload?.event) {
            await outbox.update(other.seq, {
              worldId: null,
              payload: { ...payload, event: { ...payload.event, worldId: null } },
            });
            any = true;
          } else if (other.kind === 'backup.reserve') {
            // The row is reserved without a world, so the insert cannot fail on a missing world.
            await outbox.update(other.seq, {
              worldId: null,
              payload: { ...(other.payload as object), worldId: null },
            });
            any = true;
          } else {
            await outbox.update(other.seq, { worldId: null });
            any = true;
          }
          continue;
        }
        await outbox.remove(other.seq);
        any = true;
      }
    }
    return any;
  }

  /** Capacity-blocked operations whose retry time came are queued again. */
  async function releaseCapacity(ops: readonly OutboxOperation[], all: boolean): Promise<boolean> {
    let any = false;
    const time = now();
    for (const op of ops) {
      if (op.state !== 'blocked' || op.blockReason !== 'capacity') continue;
      if (!all && op.nextAttemptAt > time) continue;
      await outbox.update(op.seq, { state: 'queued', blockReason: null, nextAttemptAt: 0 });
      any = true;
    }
    return any;
  }

  async function summary(status: RunStatus, done: number, stopped: number): Promise<RunSummary> {
    const time = now();
    let next: number | null = null;
    for (const op of await outbox.list()) {
      const waiting =
        (op.state === 'queued' && op.nextAttemptAt > time) ||
        (op.state === 'blocked' && op.blockReason === 'capacity');
      if (waiting && (next === null || op.nextAttemptAt < next)) next = op.nextAttemptAt;
    }
    return { status, done, stopped, nextAttemptAt: next };
  }

  async function execute(): Promise<RunSummary> {
    if (!mine()) return summary('no_session', 0, 0);
    if (!isOnline()) return summary('offline', 0, 0);
    // Nothing is in flight when a run starts, so an operation left `in_progress` (a closed page,
    // a failed write after the call) is queued again. Operations are idempotent.
    await requeueInProgress(outbox);
    let done = 0;
    let stopped = 0;
    for (;;) {
      if (!mine()) return summary('no_session', done, stopped);
      if (!isOnline()) return summary('offline', done, stopped);
      const ops = await outbox.list();
      if (await supersede(ops)) {
        changed();
        continue;
      }
      if (await releaseCapacity(ops, false)) continue;
      const op = pick(ops);
      if (!op) return summary('finished', done, stopped);

      if (op.userId !== options.sessionUserId()) {
        await outbox.update(op.seq, { state: 'quarantined', lastError: 'user_mismatch' });
        stopped += 1;
        changed();
        continue;
      }
      const problem = malformed(op);
      if (problem !== null) {
        await outbox.update(op.seq, { state: 'quarantined', lastError: problem });
        stopped += 1;
        changed();
        continue;
      }

      const attempts = op.attempts + 1;
      await outbox.update(op.seq, { state: 'in_progress', attempts });
      changed();
      probe?.reset();
      let outcome: Awaited<ReturnType<typeof pushOperation>>;
      let threw = false;
      try {
        outcome = await pushOperation({ op, local, cloud }, op);
      } catch {
        // A local write after the call, or an adapter bug. The operation is idempotent: try again.
        threw = true;
        outcome = { status: 'retry', reason: 'internal' };
      }
      if (!mine()) {
        // The session changed while the call was in flight. The result is not applied to a
        // different user's view; the operation is retried by its own user's runner.
        await outbox.update(op.seq, { state: 'queued', attempts: op.attempts });
        return summary('no_session', done, stopped);
      }
      switch (outcome.status) {
        case 'done':
          await outbox.remove(op.seq);
          done += 1;
          // A write got through: the cloud is reachable and has room again.
          await resetWaits();
          changed();
          break;
        case 'deleted_in_cloud':
          await holdWorld(op);
          stopped += 1;
          changed();
          break;
        case 'conflict':
          // Held for the user's choice; what depends on it waits (`conflicts.ts`).
          await outbox.update(op.seq, {
            state: 'blocked',
            blockReason: 'revision_conflict',
            lastError: outcome.reason,
          });
          stopped += 1;
          changed();
          break;
        case 'retry':
        case 'failed': {
          const cls = classify(outcome.status, threw);
          const reason = outcome.reason;
          const time = now();
          switch (cls) {
            case 'offline':
              await outbox.update(op.seq, {
                state: 'queued',
                attempts: op.attempts,
                lastError: 'offline',
              });
              changed();
              return summary('offline', done, stopped);
            case 'cloud_unavailable':
            case 'transient':
              await outbox.update(op.seq, {
                state: 'queued',
                lastError: cls,
                nextAttemptAt: time + backoffMs(attempts, random),
              });
              changed();
              return summary(cls === 'transient' ? 'retrying' : 'cloud_unavailable', done, stopped);
            case 'unknown':
              if (attempts >= UNKNOWN_ATTEMPTS) {
                await outbox.update(op.seq, {
                  state: 'failed',
                  lastError: threw ? 'internal' : 'unknown',
                });
                stopped += 1;
                changed();
                break;
              }
              await outbox.update(op.seq, {
                state: 'queued',
                lastError: threw ? 'internal' : 'unknown',
                nextAttemptAt: time + backoffMs(attempts, random),
              });
              changed();
              return summary('retrying', done, stopped);
            case 'auth':
              await outbox.update(op.seq, {
                state: 'queued',
                attempts: op.attempts,
                lastError: 'auth',
              });
              changed();
              return summary('auth_required', done, stopped);
            case 'capacity':
              await outbox.update(op.seq, {
                state: 'blocked',
                blockReason: 'capacity',
                lastError: 'capacity',
                nextAttemptAt: time + (options.capacityRetryMs ?? CAPACITY_RETRY_MS),
              });
              stopped += 1;
              changed();
              break;
            case 'too_large':
              await outbox.update(op.seq, { state: 'failed', lastError: 'request_too_large' });
              stopped += 1;
              changed();
              break;
            case 'permanent':
              await outbox.update(op.seq, { state: 'failed', lastError: reason });
              stopped += 1;
              changed();
              break;
          }
          break;
        }
      }
    }
  }

  /** The class of a failed push: what the adapter saw, refined by what the handler decided. */
  function classify(status: 'retry' | 'failed', threw: boolean): FailureClass {
    if (threw) return 'unknown';
    const seen = probe?.last()?.class ?? null;
    if (status === 'failed') return seen === 'auth' ? 'auth' : 'permanent';
    if (seen === null) return 'cloud_unavailable';
    return seen === 'permanent' ? 'unknown' : seen;
  }

  /** A success ends every wait: backoffs and capacity blocks (design 5.5, 5.10). */
  async function resetWaits(): Promise<void> {
    const ops = await outbox.list();
    const time = now();
    await releaseCapacity(ops, true);
    for (const op of ops) {
      if (op.state === 'queued' && op.nextAttemptAt > time) {
        await outbox.update(op.seq, { nextAttemptAt: 0 });
      }
    }
  }

  /** The world is gone from the cloud: hold every operation of it (design 5.4). */
  async function holdWorld(trigger: OutboxOperation): Promise<void> {
    for (const op of await outbox.list()) {
      const same =
        op.seq === trigger.seq || (trigger.worldId !== null && op.worldId === trigger.worldId);
      if (same && op.state !== 'quarantined') {
        await outbox.update(op.seq, {
          state: 'blocked',
          blockReason: 'deleted_in_cloud',
          lastError: null,
        });
      }
    }
  }

  return {
    run() {
      active ??= execute().finally(() => {
        active = null;
      });
      return active;
    },
    async retryNow() {
      const ops = await outbox.list();
      await releaseCapacity(ops, true);
      for (const op of ops) {
        if (op.state === 'queued' && op.nextAttemptAt > 0) {
          await outbox.update(op.seq, { nextAttemptAt: 0 });
        } else if (op.state === 'failed' && op.lastError === LAYOUT_CHANGED_ELSEWHERE) {
          await outbox.update(op.seq, {
            state: 'queued',
            attempts: 0,
            nextAttemptAt: 0,
            lastError: null,
          });
        }
      }
    },
  };
}
