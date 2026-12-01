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
 * Insert-only provenance records for one authenticated owner (bound by the factory).
 * There is no method that edits an event. Status is never stored or derived here.
 */
export interface ProvenanceRepository {
  /**
   * Appends an event with empty transactions and verifications; the server assigns `createdAt`.
   * Appending identical content under an existing id succeeds and returns the stored event.
   * Errors: `validation`; `not_found` (resource `world`) when a non-null `worldId` is missing;
   * `integrity` when the id exists with different content; `conflict` (`already_exists`) when a
   * different id already holds the same `eventHash`.
   */
  appendEvent(event: NewProvenanceEvent): Promise<Result<ProvenanceEvent>>;

  /** Errors: `not_found`. */
  getEvent(id: string): Promise<Result<ProvenanceEvent>>;

  /** Events in append order, optionally filtered. */
  listEvents(filter?: ProvenanceEventFilter): Promise<Result<readonly ProvenanceEvent[]>>;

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
