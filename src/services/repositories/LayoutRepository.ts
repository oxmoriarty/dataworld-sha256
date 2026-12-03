import type { StoredLayout, StoredPositions } from '../../core/model/types';
import type { Result } from '../../core/result';

/**
 * Manual node positions of one world for one authenticated owner (bound by the factory).
 * Only nodes the user moved are stored. Writes are compare-and-set on `revision`.
 */
export interface LayoutRepository {
  /**
   * The stored layout, or an empty one (`positions` `{}`, `revision` 0) when none was stored.
   * Errors: `not_found` (resource `world`).
   */
  getLayout(worldId: string): Promise<Result<StoredLayout>>;

  /**
   * Merges `localMoves` (entity key to absolute [x, y]) into the stored positions and bumps the
   * revision. The replaced layout is kept as `previous`.
   * Errors: `validation` (bad pair, unknown entity key); `not_found` (resource `world`);
   * `conflict` (`revision_mismatch`, resource `layout`) when `expectedRevision` is stale.
   */
  applyLayout(
    worldId: string,
    localMoves: StoredPositions,
    expectedRevision: number,
  ): Promise<Result<StoredLayout>>;

  /**
   * Removes every stored position (`positions` `{}`) and bumps the revision, with the same
   * compare-and-set as `applyLayout`. Errors: `not_found` (resource `world`); `conflict`.
   */
  resetLayout(worldId: string, expectedRevision: number): Promise<Result<StoredLayout>>;

  /**
   * Saves the immediately previous positions as a new revision (design 5.9, R-17.4 AC5). The
   * layout it replaces becomes the new `previous`, so a second restore undoes the first.
   * Errors: `not_found` (resource `world`); `conflict` (`revision_mismatch`, or `invalid_transition`
   * when no previous layout exists).
   */
  restorePreviousLayout(worldId: string, expectedRevision: number): Promise<Result<StoredLayout>>;
}
