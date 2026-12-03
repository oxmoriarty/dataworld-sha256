/**
 * What the sync service needs from its two sides (design 2.2: `services/sync` is the only module
 * that talks to both the device and the cloud). The device side is implemented in `adapters/local`
 * over IndexedDB, the cloud side in `adapters/cloud` over the narrow Supabase client. Neither side
 * leaks a database handle or an SDK type into the service.
 */
import type { Entity, Relationship, WorldSummary } from '../../core/model/types';
import type { Result } from '../../core/result';
import type { RepositorySet } from '../repositories';
import type { OperationState, OutboxOperation, WorldHeader } from './operations';

/** The fields of an operation the runner changes. `null` removes `blockReason`. */
export interface OutboxUpdate {
  readonly state?: OperationState;
  readonly blockReason?: string | null;
  readonly attempts?: number;
  readonly nextAttemptAt?: number;
  readonly lastError?: string | null;
}

/** The runner's view of one user's outbox. */
export interface OutboxStore {
  /** Every operation in `seq` order. */
  list(): Promise<readonly OutboxOperation[]>;
  update(seq: number, patch: OutboxUpdate): Promise<void>;
  remove(seq: number): Promise<void>;
}

/** The device side of a sync run: the outbox, the rows the upload chunks are made of, and cache bookkeeping after a push. */
export interface LocalSyncStore {
  readonly outbox: OutboxStore;
  /** Rows `[index * size, (index + 1) * size)` of the world's entities ordered by key (code units). */
  readEntityChunk(worldId: string, index: number, size: number): Promise<readonly Entity[]>;
  readRelationshipChunk(
    worldId: string,
    index: number,
    size: number,
  ): Promise<readonly Relationship[]>;
  /** The world finished uploading: it is now a clean cache record (no longer a draft). */
  markWorldUploaded(worldId: string): Promise<void>;
  /** Stores the revision and server fields of a world that the cloud confirmed. */
  applyWorldSummary(summary: WorldSummary): Promise<void>;
}

export interface WorldUploads {
  /**
   * Inserts the world as `uploading`. A world that already exists with the same content (and the
   * same owner) is accepted again; different content is `conflict` (`already_exists`).
   */
  begin(header: WorldHeader): Promise<Result<void>>;
  /** Inserts rows. Rows that are already stored with equal content are skipped; different content is `integrity`. */
  uploadEntities(worldId: string, rows: readonly Entity[]): Promise<Result<void>>;
  uploadRelationships(worldId: string, rows: readonly Relationship[]): Promise<Result<void>>;
  /** Marks the upload complete with its hash and counts. Repeatable. */
  complete(
    worldId: string,
    completion: { datasetHash: string; entityCount: number; relationshipCount: number },
  ): Promise<Result<void>>;
}

/** The cloud side of a push: the repositories (idempotent per design 5.2) and the upload steps. */
export interface CloudPush {
  readonly repositories: RepositorySet;
  readonly uploads: WorldUploads;
}
