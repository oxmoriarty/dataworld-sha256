/**
 * What the sync service needs from its two sides (design 2.2: `services/sync` is the only module
 * that talks to both the device and the cloud). The device side is implemented in `adapters/local`
 * over IndexedDB, the cloud side in `adapters/cloud` over the narrow Supabase client. Neither side
 * leaks a database handle or an SDK type into the service.
 */
import type {
  Entity,
  ProvenanceEvent,
  Relationship,
  Scenario,
  StoredLayout,
  StoredReport,
  StoredScenarioResult,
  World,
  WorldSummary,
} from '../../core/model/types';
import type { Result } from '../../core/result';
import type { RepositorySet } from '../repositories';
import type { StoredFileKind } from '../storage/types';
import type { FailureProbe } from './failure';
import type {
  OperationState,
  OutboxOperation,
  ReserveBackupPayload,
  ReserveFilePayload,
  WorldHeader,
} from './operations';

/** The fields of an operation the runner changes. `null` removes `blockReason`. */
export interface OutboxUpdate {
  readonly state?: OperationState;
  readonly blockReason?: string | null;
  readonly attempts?: number;
  readonly nextAttemptAt?: number;
  readonly lastError?: string | null;
  /** Used when a revision conflict is settled: the operation is sent against the cloud's revision. */
  readonly baseRevision?: number;
  /** An event operation whose world was deleted loses the world (the cloud sets it to null). */
  readonly worldId?: string | null;
  readonly payload?: unknown;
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
  /** The cached copy of cloud data that a pull writes and cache-through reads fill. */
  readonly cache: LocalCacheStore;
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
  /**
   * The cloud confirmed a record: it is no longer a draft. A record whose `revision` differs from
   * the confirmed one has newer local edits and keeps its flags.
   */
  markSynced(store: SyncedStore, id: string, revision?: number): Promise<void>;
  /**
   * The cloud confirmed this layout. It replaces the local one unless `hasMorePending` (newer
   * local moves are still queued), in which case the local layout is left alone.
   */
  settleLayout(layout: StoredLayout, hasMorePending: boolean): Promise<void>;
  /** Gives up local changes (design 5.5 "discard"). Never touches the outbox and never the cloud. */
  discardLocal(items: readonly DiscardItem[]): Promise<void>;
  /**
   * After a conflict was settled in favour of this device: the local record of `subject`
   * (`world:<id>` or `scenario:<id>`) takes `revision` as the revision it is based on, so that its
   * queued changes apply on top of the cloud's.
   */
  rebaseLocal(subject: string, revision: number): Promise<void>;
}

/**
 * A local change the user gave up. `subject` is a registry subject (`world:<id>`, `layout:<worldId>`,
 * `scenario:<id>`, `result:<id>`, `report:<id>`, `event:<id>`, `tx:<id>`, `verification:<id>`).
 * `remove` is for a record the cloud never had (it is deleted here, with what hangs on it). Without
 * it the record is only marked as the cloud's, so the next pull replaces it by the cloud version.
 */
export interface DiscardItem {
  readonly subject: string;
  readonly remove: boolean;
}

/** The cached stores whose records are confirmed one by one after a push. */
export type SyncedStore =
  'scenarios' | 'scenarioResults' | 'reports' | 'events' | 'transactions' | 'verifications';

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

/** The metadata-row steps of stored files (`file.*` on `source_files`, `backup.*` on `world_backups`). */
export interface FileOps {
  /** Reserves the row. The same row again (same id, hash and path) is accepted. */
  reserve(
    kind: StoredFileKind,
    payload: ReserveFilePayload | ReserveBackupPayload,
  ): Promise<Result<void>>;
  /**
   * Marks the row uploaded after the object was seen in Storage. Resolves `false` when the object
   * is not there (the row stays reserved). A row that is uploaded already is accepted.
   */
  markUploaded(kind: StoredFileKind, id: string): Promise<Result<boolean>>;
  /** Removes the object, then the row. A row that is gone already is accepted. */
  remove(kind: StoredFileKind, id: string): Promise<Result<void>>;
}

/** The cloud side of a push: the repositories (idempotent per design 5.2), the upload steps and the file steps. */
export interface CloudPush {
  readonly repositories: RepositorySet;
  readonly uploads: WorldUploads;
  readonly files: FileOps;
  /**
   * The classification of the failures of the calls made through this push (not the app's own
   * reads). Without one, a failed call that is not final is taken as "cloud unavailable".
   */
  readonly failures?: FailureProbe;
  /**
   * Deletes the account's `uploading` worlds older than 24 hours that this device does not need
   * (design 5.5). Returns the ids removed.
   */
  readonly removeStaleUploads?: (options: {
    readonly now: number;
    readonly hasPendingWork: (worldId: string) => boolean | Promise<boolean>;
  }) => Promise<Result<readonly string[]>>;
}

/** What a pull needs to know about a world already on the device. */
export interface CachedWorldState {
  readonly id: string;
  readonly revision: number;
  /** `cache`: the cloud confirmed it. `draft`: it exists only on this device so far. */
  readonly location: 'cache' | 'draft';
  /** Whether every entity and relationship of the summary is stored here. */
  readonly contentComplete: boolean;
  /** The dataset hash the stored world carries (immutable once the world is complete), if any. */
  readonly datasetHash?: string;
}

export interface ApplyCounts {
  readonly written: number;
  readonly removed: number;
  /**
   * Ids of records the cloud holds with different content than this device under the same id,
   * although the content is immutable (design 5.4). They are left as they are on the device.
   */
  readonly conflicts?: readonly string[];
}

/**
 * The cache the pull writes (design 5.1, 5.3). Every method writes clean records
 * (`dirty: false`, `location: 'cache'`) and never overwrites or removes a record that has queued
 * operations: the caller passes the subjects that are pending (`world:<id>`, `scenario:<id>`,
 * `layout:<id>`, `event:<id>`, `tx:<id>`, `verification:<id>`) and those records are left alone.
 */
export interface LocalCacheStore {
  worldStates(): Promise<readonly CachedWorldState[]>;
  /** Stores the summary of a cloud world. Entities and relationships are stored by `putWorldContent`. */
  upsertWorldSummary(summary: WorldSummary): Promise<'created' | 'updated' | 'unchanged'>;
  /**
   * Stores the entities and relationships of a world (immutable, fetched once). A row that is stored
   * already with other content is kept as it is. Returns how many such rows there were.
   */
  putWorldContent(world: World): Promise<number>;
  /** Removes a world and everything cached under it. Provenance events stay, with no world. */
  removeWorld(worldId: string): Promise<void>;
  applyScenarios(
    worldId: string,
    scenarios: readonly Scenario[],
    pending: ReadonlySet<string>,
  ): Promise<ApplyCounts>;
  /** Replaces the layout of the world unless it has queued operations. Returns whether it changed. */
  applyLayout(layout: StoredLayout, pending: ReadonlySet<string>): Promise<boolean>;
  /**
   * Merges the cloud's events with their transactions and checks. `failed` ids are cloud records
   * that did not pass their integrity check: they are not stored, and not treated as deleted.
   */
  applyEvents(
    events: readonly ProvenanceEvent[],
    failed: readonly string[],
    pending: ReadonlySet<string>,
    removeMissing: boolean,
  ): Promise<ApplyCounts>;
  /**
   * Stores results and reports that are not on the device yet (they are immutable). Returns the
   * ids of those the device holds with other content under the same id; they are not replaced.
   */
  putResults(records: readonly StoredScenarioResult[]): Promise<readonly string[]>;
  putReports(records: readonly StoredReport[]): Promise<readonly string[]>;
  /** When the last complete pull finished (milliseconds), or null. */
  lastSynced(): Promise<number | null>;
  setLastSynced(at: number): Promise<void>;
}
