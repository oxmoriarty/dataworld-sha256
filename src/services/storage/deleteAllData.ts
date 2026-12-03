/**
 * "Delete all my data" (design 5.11, 12.9; R-19.6 AC1 and AC2).
 *
 * Order: Storage objects first, through the Storage API, then the database rows (worlds with
 * everything under them, backup rows, provenance events). A failure in one step is recorded and
 * the run goes on with the next, so the report lists everything that is left. Only the signed-in
 * user's own data is touched, because every dependency is bound to that user.
 *
 * This removes application data only. The authentication account is never touched: nothing in
 * this module calls anything that deletes a user (D2, R-19.8).
 */
import type { Result } from '../../core/result';
import type { ProvenanceRepository, WorldRepository } from '../repositories';
import type { UserFilesCleanup } from './types';

export interface CountOutcome {
  readonly deleted: number;
  /** Items found but not deleted. */
  readonly failed: number;
  /** The list could not be read, so there may be items that were not found. */
  readonly listingFailed: boolean;
}

export interface DeleteAllReport {
  /** Storage objects confirmed removed. */
  readonly objectsRemoved: number;
  /** Objects that could not be removed. They stay until "Check stored files". */
  readonly orphans: readonly string[];
  /** A Storage folder could not be listed, so objects may remain. */
  readonly storageListingFailed: boolean;
  /** A removal was refused because the platform is at its limit: the administrator has to act. */
  readonly capacity: boolean;
  readonly capacityKind?: 'space' | 'service';
  /** Worlds (with their scenarios, results, reports, layouts and file records). */
  readonly worlds: CountOutcome;
  readonly backups: CountOutcome;
  readonly events: CountOutcome;
  /** Provenance records that could not be identified for deletion (no readable id). */
  readonly unidentifiedEvents: number;
  /** True only when nothing is left to report. */
  readonly complete: boolean;
}

export interface DeleteAllDeps {
  readonly files: UserFilesCleanup;
  readonly listWorldIds: () => Promise<Result<readonly string[]>>;
  readonly worlds: Pick<WorldRepository, 'deleteWorld'>;
  readonly provenance: Pick<ProvenanceRepository, 'listEvents' | 'deleteEvent'>;
}

async function deleteEach(
  ids: readonly string[],
  remove: (id: string) => Promise<Result<void>>,
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  for (const id of ids) {
    const r = await remove(id);
    // A record that is already gone counts as deleted: the aim is that it no longer exists.
    if (r.ok || r.error.kind === 'not_found') deleted += 1;
    else failed += 1;
  }
  return { deleted, failed };
}

export async function deleteAllMyData(deps: DeleteAllDeps): Promise<DeleteAllReport> {
  // 1. Storage objects.
  const objects = await deps.files.removeAllObjects();
  const objectsRemoved = objects.ok ? objects.value.removed : 0;
  const orphans = objects.ok ? objects.value.orphans : [];
  const storageListingFailed = !objects.ok || objects.value.listingFailed;
  const capacity = objects.ok && objects.value.capacity;
  const capacityKind = objects.ok ? objects.value.capacityKind : undefined;

  // 2. Rows. Worlds first: their scenarios, results, reports, layouts and file records go with them.
  const worldIds = await deps.listWorldIds();
  const worlds: CountOutcome = worldIds.ok
    ? {
        ...(await deleteEach(worldIds.value, (id) => deps.worlds.deleteWorld(id))),
        listingFailed: false,
      }
    : { deleted: 0, failed: 0, listingFailed: true };

  const backupRows = await deps.files.removeBackupRows();
  const backups: CountOutcome = backupRows.ok
    ? { deleted: backupRows.value.removed, failed: backupRows.value.failed, listingFailed: false }
    : { deleted: 0, failed: 0, listingFailed: true };

  const listed = await deps.provenance.listEvents();
  let events: CountOutcome = { deleted: 0, failed: 0, listingFailed: true };
  let unidentifiedEvents = 0;
  if (listed.ok) {
    const ids = [
      ...listed.value.events.map((e) => e.id),
      ...listed.value.failed.flatMap((f) => (f.id === null ? [] : [f.id])),
    ];
    unidentifiedEvents = listed.value.failed.filter((f) => f.id === null).length;
    events = {
      ...(await deleteEach(ids, (id) => deps.provenance.deleteEvent(id))),
      listingFailed: false,
    };
  }

  const complete =
    orphans.length === 0 &&
    !storageListingFailed &&
    !worlds.listingFailed &&
    worlds.failed === 0 &&
    !backups.listingFailed &&
    backups.failed === 0 &&
    !events.listingFailed &&
    events.failed === 0 &&
    unidentifiedEvents === 0;

  return {
    objectsRemoved,
    orphans,
    storageListingFailed,
    capacity,
    ...(capacityKind === undefined ? {} : { capacityKind }),
    worlds,
    backups,
    events,
    unidentifiedEvents,
    complete,
  };
}
