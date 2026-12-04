/**
 * Pull (design 5.3, 5.4, R-17.6): bring the device's cache up to date with the cloud after a
 * push. It never writes to the cloud.
 *
 * - Worlds: the cloud list (id, revision, counts, hash) is compared with the cache. A new world
 *   is stored, a world with another revision is updated, an equal one is left alone.
 * - Entities and relationships are immutable. They are fetched once per world, when the cache
 *   does not hold the whole world yet, and the dataset hash is checked by the cloud read.
 * - Scenarios, layouts and provenance records are fetched for every world and merged by revision
 *   or id. A record with queued operations is never replaced.
 * - Deletion (R-17.6 AC2 and AC3): a world the cloud confirmed earlier and no longer lists is
 *   removed from the cache. If it has queued operations, they are held (`blocked`,
 *   `deleted_in_cloud`) and the world is reported, so the user can export or discard.
 * - Results and reports are not pulled: they are fetched when a scenario or world is opened
 *   (`cacheThrough.ts`).
 * - Immutable content (design 5.4, R-17.4): a world, an event, a transaction or a check that the
 *   cloud holds with other content than the device under the same id is never overwritten on
 *   either side. The pull reports it as an `integrity` problem (the same class as a failed hash
 *   check) and does not store "Last synced".
 * - "Last synced" is stored only after a pull that finished without a failed step.
 */
import type { Result } from '../../core/result';
import { dependenciesOf, malformed } from './registry';
import type { OutboxOperation } from './operations';
import type { CloudPush, LocalSyncStore } from './ports';

export type PullStatus = 'complete' | 'incomplete' | 'cloud_unavailable';

export interface PullSummary {
  readonly status: PullStatus;
  /** Worlds stored or updated in the cache. */
  readonly changed: readonly string[];
  /** Worlds that were already up to date. */
  readonly unchanged: readonly string[];
  /** Worlds whose entities and relationships were downloaded. */
  readonly contentFetched: readonly string[];
  /** Worlds removed from the cache because they were deleted in the cloud. */
  readonly removed: readonly string[];
  /** Worlds deleted in the cloud that still have queued operations on this device. */
  readonly deletedInCloud: readonly string[];
  /** Provenance records stored or removed in the cache. */
  readonly events: { readonly written: number; readonly removed: number };
  /**
   * Steps that failed, with a fixed reason. `worldId` is empty for the provenance read. `ids` names
   * the provenance events an `integrity` problem is about.
   */
  readonly problems: readonly {
    readonly worldId: string;
    readonly reason: string;
    readonly ids?: readonly string[];
  }[];
}

export interface PullOptions {
  readonly local: LocalSyncStore;
  readonly cloud: CloudPush;
  readonly now?: () => number;
}

function failedReason(result: Result<unknown>): string {
  return result.ok ? '' : result.error.kind;
}

/** Subjects with operations still queued, held or failed on this device. */
function pendingSubjects(ops: readonly OutboxOperation[]): Set<string> {
  const subjects = new Set<string>();
  for (const op of ops) if (malformed(op) === null) subjects.add(dependenciesOf(op).subject);
  return subjects;
}

export async function pullOnce(options: PullOptions): Promise<PullSummary> {
  const { local, cloud } = options;
  const now = options.now ?? ((): number => Date.now());
  const changed: string[] = [];
  const unchanged: string[] = [];
  const contentFetched: string[] = [];
  const removed: string[] = [];
  const deletedInCloud: string[] = [];
  const problems: { worldId: string; reason: string; ids?: readonly string[] }[] = [];
  let events = { written: 0, removed: 0 };
  const summary = (status: PullStatus): PullSummary => ({
    status,
    events,
    changed,
    unchanged,
    contentFetched,
    removed,
    deletedInCloud,
    problems,
  });

  const listed = await cloud.repositories.worlds.listWorlds();
  if (!listed.ok)
    return summary(listed.error.kind === 'unavailable' ? 'cloud_unavailable' : 'incomplete');
  const cloudWorlds = listed.value;
  const cloudIds = new Set(cloudWorlds.map((w) => w.id));

  const ops = await local.outbox.list();
  const pending = pendingSubjects(ops);
  const states = new Map((await local.cache.worldStates()).map((s) => [s.id, s]));
  let incomplete = false;

  // Deletion detection: confirmed worlds that the cloud no longer lists.
  for (const state of states.values()) {
    if (state.location !== 'cache' || cloudIds.has(state.id)) continue;
    const held = ops.filter((o) => o.worldId === state.id && o.state !== 'quarantined');
    if (held.length === 0) {
      await local.cache.removeWorld(state.id);
      removed.push(state.id);
    } else {
      for (const op of held) {
        await local.outbox.update(op.seq, {
          state: 'blocked',
          blockReason: 'deleted_in_cloud',
          lastError: null,
        });
      }
      deletedInCloud.push(state.id);
    }
  }

  for (const summaryOfWorld of cloudWorlds) {
    const id = summaryOfWorld.id;
    const state = states.get(id);
    // A world's content never changes once it is complete: another hash for the same id is a data
    // error, not an update. Nothing of it is stored or replaced.
    if (
      state?.location === 'cache' &&
      state.datasetHash !== undefined &&
      state.datasetHash !== summaryOfWorld.datasetHash
    ) {
      problems.push({ worldId: id, reason: 'integrity' });
      incomplete = true;
      continue;
    }
    // A draft that is still uploading, or a world with queued changes, keeps its own state.
    const ownedByDevice = state?.location === 'draft' || pending.has(`world:${id}`);
    let touched = false;
    if (!ownedByDevice) {
      const result = await local.cache.upsertWorldSummary(summaryOfWorld);
      touched = result !== 'unchanged';
    }
    if (state?.location !== 'draft' && !(state?.contentComplete ?? false)) {
      const full = await cloud.repositories.worlds.getWorld(id);
      if (full.ok) {
        const mismatched = await local.cache.putWorldContent(full.value);
        contentFetched.push(id);
        touched = true;
        if (mismatched > 0) {
          problems.push({ worldId: id, reason: 'integrity' });
          incomplete = true;
        }
      } else {
        problems.push({ worldId: id, reason: failedReason(full) });
        incomplete = true;
        continue;
      }
    }

    const scenarios = await cloud.repositories.scenarios.listScenarios(id);
    if (scenarios.ok) {
      const counts = await local.cache.applyScenarios(id, scenarios.value, pending);
      if (counts.written + counts.removed > 0) touched = true;
    } else {
      problems.push({ worldId: id, reason: failedReason(scenarios) });
      incomplete = true;
    }
    const layout = await cloud.repositories.layouts.getLayout(id);
    if (layout.ok) {
      if (await local.cache.applyLayout(layout.value, pending)) touched = true;
    } else {
      problems.push({ worldId: id, reason: failedReason(layout) });
      incomplete = true;
    }
    (touched ? changed : unchanged).push(id);
  }

  // Provenance records of every world, and those whose world is gone, in one read.
  const listedEvents = await cloud.repositories.provenance.listEvents();
  if (listedEvents.ok) {
    const failed = listedEvents.value.failed;
    const applied = await local.cache.applyEvents(
      listedEvents.value.events,
      failed.flatMap((f) => (f.id === null ? [] : [f.id])),
      pending,
      // A cloud record that cannot even be named may be a cached one: nothing is removed then.
      !failed.some((f) => f.id === null),
    );
    events = { written: applied.written, removed: applied.removed };
    if (applied.conflicts !== undefined && applied.conflicts.length > 0) {
      problems.push({ worldId: '', reason: 'integrity', ids: applied.conflicts });
      incomplete = true;
    }
  } else {
    problems.push({ worldId: '', reason: failedReason(listedEvents) });
    incomplete = true;
  }

  if (incomplete) return summary('incomplete');
  await local.cache.setLastSynced(now());
  return summary('complete');
}
