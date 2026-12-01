import type { NewWorld, World, WorldMetadataPatch, WorldSummary } from '../../core/model/types';
import type { Result } from '../../core/result';

/**
 * Worlds for one authenticated owner. The owner is bound by the factory that creates the
 * instance, so no method takes a user id.
 */
export interface WorldRepository {
  /**
   * Stores a new world. The server assigns `revision` (1) and `createdAt`.
   * Errors: `validation`; `conflict` (`already_exists`) when the id is taken.
   */
  createWorld(world: NewWorld): Promise<Result<World>>;

  /** Errors: `not_found` when no world has this id. */
  getWorld(id: string): Promise<Result<World>>;

  /** Summaries in creation order. Errors: none expected beyond adapter-level `unavailable`. */
  listWorlds(): Promise<Result<readonly WorldSummary[]>>;

  /**
   * Applies a metadata patch and increments `revision` by one.
   * Errors: `validation`; `not_found`; `conflict` (`revision_mismatch`) when
   * `expectedRevision` is not the stored revision.
   */
  updateWorldMetadata(
    id: string,
    patch: WorldMetadataPatch,
    expectedRevision: number,
  ): Promise<Result<WorldSummary>>;

  /**
   * Deletes the world and its scenarios. Provenance events are kept with `worldId` set to null.
   * Errors: `not_found`.
   */
  deleteWorld(id: string): Promise<Result<void>>;
}
