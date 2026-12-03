/**
 * The single-tab outbox runner with "Sync now" (design 5.3, R-17.1, R-17.2). One run takes the
 * next runnable operation, sends it and deletes it on success, until nothing is runnable.
 *
 * - Order: `seq` order, except that an operation waits for the earlier operations it depends on
 *   (`registry.blockerOf`). A failed or blocked operation holds back only its dependants.
 * - Identity: an operation whose `userId` differs from the session user is not run (it is
 *   quarantined, R-17.1 AC4). A run ends as soon as the session user is not the runner's user.
 * - One run at a time per runner. A second `run` call while one is active returns the same run.
 * - No leader election: two tabs each have a runner, and idempotent operations make that safe but
 *   wasteful. Web Locks arrive with P17.16.
 * - Stage 3 does not classify errors: an unreachable cloud ends the run and the operation stays
 *   queued, anything else marks the operation `failed` and the run goes on with independent work.
 */
import { malformed, blockerOf } from './registry';
import { pushOperation } from './handlers';
import type { OutboxOperation } from './operations';
import type { CloudPush, LocalSyncStore } from './ports';

export type RunStatus =
  /** Nothing is left that can run now. Failed or held operations may remain. */
  | 'finished'
  /** The browser is offline. Nothing was sent. */
  | 'offline'
  /** The cloud could not be reached. The operation that met it stays queued. */
  | 'cloud_unavailable'
  /** No session, or the session belongs to someone else. Nothing was sent. */
  | 'no_session';

export interface RunSummary {
  readonly status: RunStatus;
  /** Operations pushed and removed by this run. */
  readonly done: number;
  /** Operations that ended `failed`, `blocked` or `quarantined` in this run. */
  readonly stopped: number;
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
  /** Called after every operation changed state, so a status display can update. */
  readonly onChange?: () => void;
}

export interface SyncRunner {
  /** Pushes until nothing is runnable. */
  run(): Promise<RunSummary>;
}

export function createSyncRunner(options: RunnerOptions): SyncRunner {
  const { userId, local, cloud } = options;
  const isOnline = options.isOnline ?? ((): boolean => true);
  const now = options.now ?? ((): number => Date.now());
  const outbox = local.outbox;
  let active: Promise<RunSummary> | null = null;
  let requeued = false;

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

  async function execute(): Promise<RunSummary> {
    if (!mine()) return { status: 'no_session', done: 0, stopped: 0 };
    if (!isOnline()) return { status: 'offline', done: 0, stopped: 0 };
    if (!requeued) {
      // Operations left `in_progress` by a closed page are queued again. They are idempotent.
      requeued = true;
      for (const op of await outbox.list()) {
        if (op.state === 'in_progress') await outbox.update(op.seq, { state: 'queued' });
      }
    }
    let done = 0;
    let stopped = 0;
    for (;;) {
      if (!mine()) return { status: 'no_session', done, stopped };
      if (!isOnline()) return { status: 'offline', done, stopped };
      const ops = await outbox.list();
      const op = pick(ops);
      if (!op) return { status: 'finished', done, stopped };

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

      await outbox.update(op.seq, { state: 'in_progress', attempts: op.attempts + 1 });
      changed();
      const outcome = await pushOperation({ op, local, cloud }, op);
      if (!mine()) {
        // The session changed while the call was in flight. The result is not applied to a
        // different user's view; the operation is retried by its own user's runner.
        await outbox.update(op.seq, { state: 'queued' });
        return { status: 'no_session', done, stopped };
      }
      switch (outcome.status) {
        case 'done':
          await outbox.remove(op.seq);
          done += 1;
          changed();
          break;
        case 'retry':
          await outbox.update(op.seq, { state: 'queued', lastError: outcome.reason });
          changed();
          return { status: 'cloud_unavailable', done, stopped };
        case 'failed':
          await outbox.update(op.seq, { state: 'failed', lastError: outcome.reason });
          stopped += 1;
          changed();
          break;
        case 'deleted_in_cloud':
          await holdWorld(op);
          stopped += 1;
          changed();
          break;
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
  };
}
