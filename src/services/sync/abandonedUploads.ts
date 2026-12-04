/**
 * Abandoned uploads (design 5.5, R-17.5 AC4). A world still `uploading` in the cloud is removed by
 * its owner only when it is older than 24 hours and this account has no local copy of it and no
 * outbox operation for it. An operation counts whatever its state, so a world that is blocked by
 * capacity, failed or held is never removed for staleness. The interrupted uploads that this
 * device still has work for simply continue: their chunk operations stay in the outbox until the
 * cloud confirmed them.
 */
import type { CloudPush, LocalSyncStore } from './ports';

export async function removeAbandonedUploads(options: {
  readonly local: LocalSyncStore;
  readonly cloud: CloudPush;
  readonly now?: () => number;
}): Promise<readonly string[]> {
  const { local, cloud } = options;
  if (!cloud.removeStaleUploads) return [];
  const now = options.now ?? ((): number => Date.now());
  const removed = await cloud.removeStaleUploads({
    now: now(),
    // Read at the moment of the question, so work queued during the sync is seen.
    hasPendingWork: async (worldId) => {
      if ((await local.cache.worldStates()).some((s) => s.id === worldId)) return true;
      return (await local.outbox.list()).some((op) => op.worldId === worldId);
    },
  });
  return removed.ok ? removed.value : [];
}
