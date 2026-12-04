/**
 * Outbox operations (design 5.2, R-17.1). The set of kinds is closed: `OPERATION_KINDS` lists every
 * kind and `operations.test.ts` fails when a kind is added or removed without the test (and the
 * design table) being updated. An operation is persisted in the owner's database, so the shape of
 * a record and of each payload is a stored format.
 *
 * `backup.*` and `file.*` are the three file operations for the two metadata tables:
 * `file.*` act on `source_files` (original CSVs) and `backup.*` on `world_backups`.
 */
import type {
  AnchorTx,
  NewProvenanceEvent,
  NewScenario,
  ReceiptUpdate,
  ScenarioPatch,
  StoredPositions,
  StoredReport,
  StoredScenarioResult,
  VerificationCheck,
  WorldMetadataPatch,
} from '../../core/model/types';

export const OPERATION_KINDS = [
  'world.create',
  'world.upload_entities',
  'world.upload_relationships',
  'world.complete',
  'world.update_meta',
  'world.delete',
  'layout.apply',
  'layout.reset',
  'layout.restore_previous',
  'scenario.upsert',
  'scenario.delete',
  'result.insert',
  'report.insert',
  'report.delete',
  'event.insert',
  'event.delete',
  'tx.insert',
  'tx.update_receipt',
  'verification.insert',
  'file.reserve',
  'file.mark_uploaded',
  'file.delete',
  'backup.reserve',
  'backup.mark_uploaded',
  'backup.delete',
] as const;

export type OperationKind = (typeof OPERATION_KINDS)[number];

export const OPERATION_STATES = [
  'queued',
  'in_progress',
  'blocked',
  'failed',
  'quarantined',
] as const;
export type OperationState = (typeof OPERATION_STATES)[number];

/** One persisted outbox record (design 5.2). `seq` is assigned by the store and orders the queue. */
export interface OutboxOperation {
  readonly id: string;
  readonly seq: number;
  readonly userId: string;
  /** The world the operation belongs to, or null (an event of a deleted world, or a file-less operation). */
  readonly worldId: string | null;
  readonly kind: OperationKind;
  readonly payload: unknown;
  /** The revision the device last saw, for the operations that compare revisions. */
  readonly baseRevision?: number;
  readonly state: OperationState;
  readonly blockReason?: string;
  readonly attempts: number;
  readonly nextAttemptAt: number;
  readonly lastError: string | null;
  readonly createdAt: number;
}

/** What a repository write asks the outbox to store. The store adds the rest. */
export interface NewOperation {
  readonly kind: OperationKind;
  readonly worldId: string | null;
  readonly payload: unknown;
  readonly baseRevision?: number;
}

/** Rows per upload chunk (R-17.1 AC3). */
export const UPLOAD_CHUNK_ROWS = 500;

/** Payloads, one per kind. */
export interface WorldHeader {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly sourceLabel: string;
  readonly isSynthetic: boolean;
  readonly schemaVersion: 1;
  readonly flowTypes: readonly string[];
  readonly entityCount: number;
  readonly relationshipCount: number;
  readonly datasetHash: string;
}

export interface UploadChunkPayload {
  readonly worldId: string;
  /** Chunk number n: the rows `[n * size, (n + 1) * size)` of the world's rows ordered by key. */
  readonly index: number;
  readonly size: number;
  /** How many rows the chunk must hold. A local copy with fewer rows is a data error. */
  readonly count: number;
}

export interface OperationPayloads {
  'world.create': { readonly world: WorldHeader };
  'world.upload_entities': UploadChunkPayload;
  'world.upload_relationships': UploadChunkPayload;
  'world.complete': {
    readonly worldId: string;
    readonly datasetHash: string;
    readonly entityCount: number;
    readonly relationshipCount: number;
  };
  'world.update_meta': { readonly worldId: string; readonly patch: WorldMetadataPatch };
  'world.delete': { readonly worldId: string };
  'layout.apply': { readonly worldId: string; readonly localMoves: StoredPositions };
  'layout.reset': { readonly worldId: string };
  'layout.restore_previous': { readonly worldId: string; readonly positions: StoredPositions };
  'scenario.upsert':
    | { readonly mode: 'create'; readonly scenario: NewScenario }
    | { readonly mode: 'update'; readonly id: string; readonly patch: ScenarioPatch };
  'scenario.delete': { readonly id: string };
  'result.insert': { readonly record: StoredScenarioResult };
  'report.insert': { readonly record: StoredReport };
  'report.delete': { readonly id: string };
  'event.insert': { readonly event: NewProvenanceEvent };
  'event.delete': { readonly id: string };
  'tx.insert': { readonly eventId: string; readonly transaction: AnchorTx };
  'tx.update_receipt': { readonly transactionId: string; readonly update: ReceiptUpdate };
  'verification.insert': { readonly eventId: string; readonly check: VerificationCheck };
  'file.reserve': ReserveFilePayload;
  'file.mark_uploaded': { readonly id: string };
  'file.delete': { readonly id: string };
  'backup.reserve': ReserveBackupPayload;
  'backup.mark_uploaded': { readonly id: string };
  'backup.delete': { readonly id: string };
}

export interface ReserveFilePayload {
  readonly id: string;
  readonly worldId: string;
  readonly role: 'entities' | 'relationships' | 'edge_list';
  readonly name: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface ReserveBackupPayload {
  readonly id: string;
  readonly worldId: string | null;
  readonly name: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly gzip: boolean;
}

export function isOperationKind(value: unknown): value is OperationKind {
  return typeof value === 'string' && (OPERATION_KINDS as readonly string[]).includes(value);
}
