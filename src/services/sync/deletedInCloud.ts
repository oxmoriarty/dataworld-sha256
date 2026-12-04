/**
 * A world deleted in the cloud while this device still has operations for it (design 5.4,
 * R-17.6 AC3). The pull holds those operations and the world stays on the device, so the user can
 * export a backup of it. `discardDeletedWorld` is the other choice: it removes the world and its
 * held operations from this device. Nothing here touches the cloud.
 */
import type { LocalSyncStore } from './ports';
import { dependenciesOf, malformed } from './registry';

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

/**
 * Removes the world from this device with every operation held for it. Provenance records of the
 * world that never reached the cloud go too, with their transactions and checks (`tx.insert` and
 * `verification.insert` carry no world id, so they are found through the event they hang on).
 */
export async function discardDeletedWorld(local: LocalSyncStore, worldId: string): Promise<void> {
  const ops = await local.outbox.list();
  const unsentEvents = new Set(
    ops.flatMap((op) => {
      const event = (op.payload as { event?: { id?: unknown } } | null)?.event;
      return op.kind === 'event.insert' && op.worldId === worldId && typeof event?.id === 'string'
        ? [event.id]
        : [];
    }),
  );
  for (const op of ops) {
    const hangsOnUnsentEvent =
      malformed(op) === null &&
      [...unsentEvents].some((id) => {
        const deps = dependenciesOf(op);
        return deps.subject === `event:${id}` || deps.requires.includes(`event:${id}`);
      });
    if (op.worldId === worldId || hangsOnUnsentEvent) await local.outbox.remove(op.seq);
  }
  await local.discardLocal(
    [...unsentEvents].map((id) => ({ subject: `event:${id}`, remove: true })),
  );
  await local.cache.removeWorld(worldId);
}
