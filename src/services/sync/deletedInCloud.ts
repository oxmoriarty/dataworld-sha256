/**
 * A world deleted in the cloud while this device still has operations for it (design 5.4,
 * R-17.6 AC3). The pull holds those operations and the world stays on the device, so the user can
 * export a backup of it. `discardDeletedWorld` is the other choice: it removes the world and its
 * held operations from this device. Nothing here touches the cloud.
 */
import type { LocalSyncStore } from './ports';

/** Worlds that have operations held because the cloud no longer has them. */
export async function worldsDeletedInCloud(local: LocalSyncStore): Promise<readonly string[]> {
  const ids = new Set<string>();
  for (const op of await local.outbox.list()) {
    if (op.state === 'blocked' && op.blockReason === 'deleted_in_cloud' && op.worldId !== null) {
      ids.add(op.worldId);
    }
  }
  return [...ids];
}

/** Removes the world from this device with every operation held for it. */
export async function discardDeletedWorld(local: LocalSyncStore, worldId: string): Promise<void> {
  for (const op of await local.outbox.list()) {
    if (op.worldId === worldId) await local.outbox.remove(op.seq);
  }
  await local.cache.removeWorld(worldId);
}
