/**
 * The last data read for a backup, per signed-in bundle of stores, kept in memory only. Stage 2
 * keeps no device copy of cloud worlds (design 16.1), so this is what lets an export that was
 * prepared while online still be downloaded after the connection is lost. It lives and dies with
 * the bundle (logout, user change and "Clear local data" drop the bundle, and with it this).
 */
import type { CollectedWorld } from './collectWorld';

const caches = new WeakMap<object, Map<string, CollectedWorld>>();

export function rememberCollected(owner: object, collected: CollectedWorld): void {
  let map = caches.get(owner);
  if (!map) {
    map = new Map();
    caches.set(owner, map);
  }
  map.set(collected.world.id, collected);
}

export function recallCollected(owner: object, worldId: string): CollectedWorld | undefined {
  return caches.get(owner)?.get(worldId);
}

export function forgetCollected(owner: object, worldId: string): void {
  caches.get(owner)?.delete(worldId);
}
