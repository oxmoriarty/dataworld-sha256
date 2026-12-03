import type {
  AnchorTx,
  NewProvenanceEvent,
  ProvenanceEvent,
  ReceiptUpdate,
  VerificationCheck,
} from '../../core/model/types';
import type { Result } from '../../core/result';

export interface ProvenanceEventFilter {
  /** A world id selects that world's events. `null` selects events whose world was deleted. */
  readonly worldId?: string | null;
}

/**
 * Why a stored record was left out of a list (owner decision 16.11):
 * - `hash_mismatch`: a provenance event whose content does not match its stored hash.
 * - `invalid_record`: a row or record that failed validation or decoding.
 */
export type FailedRecordReason = 'hash_mismatch' | 'invalid_record';

/**
 * A record left out of a list. It is never returned as a valid record. `id` is `null` when the row
 * has no readable id (missing, not a string, or, for cloud rows, not a UUID); the value of an
 * unreadable id is never echoed.
 */
export interface FailedRecord {
  readonly id: string | null;
  readonly reason: FailedRecordReason;
}

/** A provenance record left out of a list. */
export type FailedProvenanceRecord = FailedRecord;

/**
 * A list load (owner decisions 16.6 and 16.11): the records that pass the hash check and decode,
 * plus the records that did not. A failing record is skipped and flagged, never shown as valid.
 */
export interface ProvenanceList {
  readonly events: readonly ProvenanceEvent[];
  readonly failed: readonly FailedProvenanceRecord[];
}

/**
 * Insert-only provenance records for one authenticated owner (bound by the factory).
 * There is no method that edits an event. Status is never stored or derived here.
 */
export interface ProvenanceRepository {
  /**
   * Appends an event with empty transactions and verifications; the server assigns `createdAt`.
   * Appending identical content under an existing id succeeds and returns the stored event.
   * Errors: `validation`; `not_found` (resource `world`) when a non-null `worldId` is missing;
   * `integrity` when the id exists with different content; `conflict` (`already_exists`) when a
   * different id already holds the same `eventHash`. `validation` (field `eventHash`) when the
   * hash is not `keccak256(canonicalJson)`.
   */
  appendEvent(event: NewProvenanceEvent): Promise<Result<ProvenanceEvent>>;

  /** Errors: `not_found`; `integrity` when the stored hash does not match the stored content. */
  getEvent(id: string): Promise<Result<ProvenanceEvent>>;

  /**
   * Events in append order, optionally filtered. Every event is checked
   * (`keccak256(canonicalJson) === eventHash`) before it is returned. An event that fails the check
   * is left out of `events` and listed in `failed` (`hash_mismatch`), as is a stored row that cannot
   * be decoded (`invalid_record`); the call still succeeds.
   */
  listEvents(filter?: ProvenanceEventFilter): Promise<Result<ProvenanceList>>;

  /** Deletes the event with its transactions and verifications. Errors: `not_found`. */
  deleteEvent(id: string): Promise<Result<void>>;

  /**
   * Records a transaction under its given receipt state. Identical content under an existing id
   * succeeds.
   * Errors: `validation`; `not_found` (resource `provenance_event`); `integrity` when the id
   * exists with different content; `conflict` (`already_exists`) when the `txHash` is already
   * recorded for this chain under another id.
   */
  addTransaction(eventId: string, transaction: AnchorTx): Promise<Result<AnchorTx>>;

  /**
   * Moves a transaction from `pending` to a terminal receipt. Repeating the same terminal value
   * with the same block number succeeds. No other field can change.
   * Errors: `validation`; `not_found` (resource `anchor_transaction`); `conflict`
   * (`invalid_transition`) for any other change.
   */
  updateTransactionReceipt(transactionId: string, update: ReceiptUpdate): Promise<Result<AnchorTx>>;

  /**
   * Records a verification check. Identical content under an existing id succeeds.
   * Errors: `validation`; `not_found` (resource `provenance_event`); `integrity` when the id
   * exists with different content.
   */
  addVerification(eventId: string, check: VerificationCheck): Promise<Result<VerificationCheck>>;
}
