/**
 * Reads that go through the device cache (design 3.5.1, 5.3, R-16.3 AC3). The cache is the
 * source for everything the user sees. A read only reaches the cloud to fill a gap:
 *
 * - `getWorld`: a world whose entities and relationships are all stored is read from the device,
 *   online or not. A world the cloud knows but the device does not hold yet (the pull has not
 *   downloaded it) is fetched, checked against its hash, stored, and then read from the device.
 *   Offline, such a world cannot be opened and the read says `unavailable`.
 * - `listResults` and `listReports`: results and reports are immutable and fetched when their
 *   scenario or world is opened. Online, the cloud's records that are missing on the device are
 *   stored first; the answer always comes from the device. A cloud failure is not an error here.
 * - `deleteReport` is the device's own: the report goes from the device and a queued `report.delete`
 *   removes it in the cloud (design 5.2, 16.16), so it works offline. A report that never left the
 *   device just loses its queued insert. A report with a queued deletion is not stored again from
 *   the cloud while the deletion waits.
 * - Everything else is the device's own repository.
 *
 * The cloud repositories here are read only.
 */
import { err, unavailable, type Result } from '../../core/result';
import type { World } from '../../core/model/types';
import type { RepositorySet } from '../repositories';
import type { LocalSyncStore } from './ports';

export interface CacheThroughOptions {
  /** The device repositories (local-first: writes also queue operations). */
  readonly local: RepositorySet;
  readonly cloud: RepositorySet;
  /**
   * The device's sync store, or null. With `create` false it is null while the database does not
   * exist; with `create` true the database is created. Null also when nothing can be stored here.
   */
  readonly sync: (create: boolean) => Promise<LocalSyncStore | null>;
  readonly isOnline: () => boolean;
}

function summarize(world: World) {
  const { entities, relationships, ...rest } = world;
  return { ...rest, entityCount: entities.length, relationshipCount: relationships.length };
}

/** Ids of reports whose deletion is queued on this device. */
async function pendingReportDeletes(sync: LocalSyncStore): Promise<ReadonlySet<string>> {
  const ids = new Set<string>();
  for (const op of await sync.outbox.list()) {
    const id = (op.payload as { id?: unknown } | null)?.id;
    if (op.kind === 'report.delete' && typeof id === 'string') ids.add(id);
  }
  return ids;
}

export function createCacheThroughRepositories(options: CacheThroughOptions): RepositorySet {
  const { local, cloud, isOnline } = options;

  async function getWorld(id: string): Promise<Result<World>> {
    const peek = await options.sync(false);
    const state = (await peek?.cache.worldStates())?.find((s) => s.id === id);
    if (state?.contentComplete === true || state?.location === 'draft') {
      return local.worlds.getWorld(id);
    }
    // Known but not downloaded yet, or not known at all: ask the cloud, if there is one to ask.
    if (!isOnline()) return state ? err(unavailable()) : local.worlds.getWorld(id);
    const fetched = await cloud.worlds.getWorld(id);
    if (!fetched.ok) {
      return fetched.error.kind === 'not_found' && state ? err(unavailable()) : fetched;
    }
    const sync = peek ?? (await options.sync(true));
    // Nothing can be stored on this device: the cloud copy is served as it is.
    if (!sync) return fetched;
    await sync.cache.upsertWorldSummary(summarize(fetched.value));
    await sync.cache.putWorldContent(fetched.value);
    return local.worlds.getWorld(id);
  }

  return {
    ...local,
    worlds: { ...local.worlds, getWorld },

    results: {
      ...local.results,
      async listResults(scenarioId) {
        if (isOnline()) {
          const sync = await options.sync(false);
          const fetched = await cloud.results.listResults(scenarioId);
          if (sync && fetched.ok) await sync.cache.putResults(fetched.value.results);
        }
        return local.results.listResults(scenarioId);
      },
      async getResult(id) {
        const found = await local.results.getResult(id);
        if (found.ok || !isOnline()) return found;
        const fetched = await cloud.results.getResult(id);
        if (!fetched.ok) return found;
        await (await options.sync(false))?.cache.putResults([fetched.value]);
        return local.results.getResult(id);
      },
    },

    reports: {
      ...local.reports,
      async listReports(worldId) {
        if (isOnline()) {
          const sync = await options.sync(false);
          const fetched = await cloud.reports.listReports(worldId);
          if (sync && fetched.ok) {
            const pending = await pendingReportDeletes(sync);
            await sync.cache.putReports(fetched.value.reports.filter((r) => !pending.has(r.id)));
          }
        }
        return local.reports.listReports(worldId);
      },
      async getReport(id) {
        const found = await local.reports.getReport(id);
        if (found.ok || !isOnline()) return found;
        const fetched = await cloud.reports.getReport(id);
        if (!fetched.ok) return found;
        const sync = await options.sync(false);
        if (sync && !(await pendingReportDeletes(sync)).has(id)) {
          await sync.cache.putReports([fetched.value]);
        }
        return local.reports.getReport(id);
      },
    },
  };
}
