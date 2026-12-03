/**
 * Deleting a world together with its stored original files (design 5.11 C, R-15.5 AC2).
 *
 * Objects are removed through the Storage API first, then the world is deleted (the database
 * cascade removes the metadata rows). If an object cannot be removed the world is deleted anyway
 * and the report lists the orphans, so the caller can tell the user to run "Check stored files".
 * Objects are never removed with SQL. If the metadata rows cannot be read at all, nothing is
 * changed and the error is returned.
 */
import { err, ok, type AppError, type Result } from '../../core/result';
import type { WorldRepository } from '../repositories';
import type { SourceFileStore } from './types';

export interface WorldDeletionReport {
  /** Stored files confirmed removed before the world was deleted. */
  readonly filesRemoved: number;
  /** Objects that could not be removed. They remain until "Check stored files". */
  readonly orphans: readonly string[];
  /** The world's folder could not be listed, so unlisted objects may remain. */
  readonly listingFailed: boolean;
  /** A removal was refused because the platform is at its limit: the administrator has to act. */
  readonly capacity: boolean;
  /** Set with `capacity`: the kind the platform reported (`space` outranks `service`). */
  readonly capacityKind?: 'space' | 'service';
}

export interface WorldDeletionFailure {
  readonly error: AppError;
  /** Files already removed when the world deletion itself failed. Their rows remain until it succeeds. */
  readonly filesRemoved: number;
}

export async function deleteWorldWithFiles(
  deps: {
    readonly worlds: WorldRepository;
    readonly files?: Pick<SourceFileStore, 'removeWorldFiles'>;
  },
  worldId: string,
): Promise<Result<WorldDeletionReport, WorldDeletionFailure>> {
  let report: WorldDeletionReport = {
    filesRemoved: 0,
    orphans: [],
    listingFailed: false,
    capacity: false,
  };
  if (deps.files) {
    const removal = await deps.files.removeWorldFiles(worldId);
    if (!removal.ok) return err({ error: removal.error, filesRemoved: 0 });
    report = {
      filesRemoved: removal.value.removed,
      orphans: removal.value.orphans,
      listingFailed: removal.value.listingFailed,
      capacity: removal.value.capacity,
      ...(removal.value.capacityKind === undefined
        ? {}
        : { capacityKind: removal.value.capacityKind }),
    };
  }
  const deleted = await deps.worlds.deleteWorld(worldId);
  if (!deleted.ok) return err({ error: deleted.error, filesRemoved: report.filesRemoved });
  return ok(report);
}
