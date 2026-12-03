/**
 * Repositories for the app in cloud mode, which is always on in real builds (design 16 item 1).
 *
 * The bundled sample is not saved anywhere until the user asks ("Save a copy to my account",
 * R-2.7 AC8), so it lives in a session-only set. Every other world goes to `cloud`, which is the
 * repository set the app saves through: the device-first set of sync stage 3 in real builds (writes
 * go to the device and queue operations), or the cloud repositories themselves in the stage 2
 * fallback. `worlds` and `layouts` are routed by world id: a world held in the session set stays
 * there (including its layout), everything else goes to `cloud`. Scenarios, results, reports and
 * provenance go to `cloud` directly, and a scenario for a session-only world is refused (no such
 * world). This overlay holds no queue and no copy of its own.
 */
import type { NewWorld, World } from '../../core/model/types';
import { ok } from '../../core/result';
import { SAMPLE_SOURCE_LABEL } from '../importer/loadSample';
import type { RepositorySet, WorldRepository } from '../repositories';

/** The sample world and nothing else is kept in the session set. */
export function isSessionOnlyWorld(
  world: Pick<World | NewWorld, 'isSynthetic' | 'sourceLabel'>,
): boolean {
  return world.isSynthetic && world.sourceLabel === SAMPLE_SOURCE_LABEL;
}

export function createSessionOverlayRepositories(
  session: RepositorySet,
  cloud: RepositorySet,
): RepositorySet {
  const sessionIds = new Set<string>();
  const inSession = (id: string): boolean => sessionIds.has(id);

  const worlds: WorldRepository = {
    async createWorld(world) {
      if (!isSessionOnlyWorld(world)) return cloud.worlds.createWorld(world);
      const created = await session.worlds.createWorld(world);
      if (created.ok) sessionIds.add(created.value.id);
      return created;
    },
    getWorld: (id) => (inSession(id) ? session.worlds.getWorld(id) : cloud.worlds.getWorld(id)),
    async listWorlds() {
      const mine = await session.worlds.listWorlds();
      if (!mine.ok) return mine;
      const theirs = await cloud.worlds.listWorlds();
      return theirs.ok ? ok([...mine.value, ...theirs.value]) : theirs;
    },
    updateWorldMetadata: (id, patch, revision) =>
      inSession(id)
        ? session.worlds.updateWorldMetadata(id, patch, revision)
        : cloud.worlds.updateWorldMetadata(id, patch, revision),
    async deleteWorld(id) {
      if (!inSession(id)) return cloud.worlds.deleteWorld(id);
      const removed = await session.worlds.deleteWorld(id);
      if (removed.ok) sessionIds.delete(id);
      return removed;
    },
  };

  return {
    worlds,
    scenarios: cloud.scenarios,
    results: cloud.results,
    reports: cloud.reports,
    provenance: cloud.provenance,
    layouts: {
      getLayout: (id) =>
        inSession(id) ? session.layouts.getLayout(id) : cloud.layouts.getLayout(id),
      applyLayout: (id, moves, rev) =>
        inSession(id)
          ? session.layouts.applyLayout(id, moves, rev)
          : cloud.layouts.applyLayout(id, moves, rev),
      resetLayout: (id, rev) =>
        inSession(id) ? session.layouts.resetLayout(id, rev) : cloud.layouts.resetLayout(id, rev),
      restorePreviousLayout: (id, rev) =>
        inSession(id)
          ? session.layouts.restorePreviousLayout(id, rev)
          : cloud.layouts.restorePreviousLayout(id, rev),
    },
  };
}
