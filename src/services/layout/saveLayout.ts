/**
 * Layout writes with the compare-and-set rebase (R-4.2 AC5, R-17.4 AC4, design 5.9).
 *
 * `saveMoves` and `resetLayout` retry up to 3 times when the server revision moved: each retry
 * reads the current layout and writes against its revision, and the repository puts this device's
 * moves on top of the stored positions, so nodes it did not move keep the cloud values.
 * `restorePrevious` makes ONE attempt: the user confirmed restoring a particular previous layout,
 * so when the layout changed meanwhile the outcome is `changed_elsewhere` and nothing is written.
 */
import { writeWithRebase, type RebaseOutcome } from '../../core/layout';
import type { StoredPositions } from '../../core/model/types';
import type { AppError, Result } from '../../core/result';
import type { StoredLayout } from '../../core/model/types';
import type { LayoutRepository } from '../repositories';

export type LayoutSaveOutcome = RebaseOutcome<AppError>;

function run(
  layouts: LayoutRepository,
  worldId: string,
  baseRevision: number,
  write: (revision: number) => Promise<Result<StoredLayout>>,
  maxAttempts?: number,
): Promise<LayoutSaveOutcome> {
  return writeWithRebase<AppError>(
    baseRevision,
    {
      read: () => layouts.getLayout(worldId),
      write: async (revision) => {
        const r = await write(revision);
        if (r.ok) return r;
        return r.error.kind === 'conflict' && r.error.reason === 'revision_mismatch'
          ? { ok: false, stale: true }
          : { ok: false, stale: false, error: r.error };
      },
    },
    maxAttempts,
  );
}

export function saveMoves(
  layouts: LayoutRepository,
  worldId: string,
  moves: StoredPositions,
  baseRevision: number,
): Promise<LayoutSaveOutcome> {
  return run(layouts, worldId, baseRevision, (rev) => layouts.applyLayout(worldId, moves, rev));
}

export function resetLayout(
  layouts: LayoutRepository,
  worldId: string,
  baseRevision: number,
): Promise<LayoutSaveOutcome> {
  return run(layouts, worldId, baseRevision, (rev) => layouts.resetLayout(worldId, rev));
}

export function restorePrevious(
  layouts: LayoutRepository,
  worldId: string,
  baseRevision: number,
): Promise<LayoutSaveOutcome> {
  return run(
    layouts,
    worldId,
    baseRevision,
    (rev) => layouts.restorePreviousLayout(worldId, rev),
    1,
  );
}
