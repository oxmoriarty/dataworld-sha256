/**
 * Typed errors of the row mappers (design 4.5, R-19.3 AC3).
 *
 * `DataIntegrityError` is thrown when a row READ from the cloud fails validation. `RowValidationError`
 * is thrown when a core value cannot be WRITTEN as a row (it would break a database CHECK, or contain
 * text PostgreSQL cannot store). Both carry only the table, the column and a fixed reason. Messages
 * are constant and never echo a value, an id, SQL or a server message.
 */

export type RowTable =
  | 'worlds'
  | 'entities'
  | 'relationships'
  | 'world_layouts'
  | 'scenarios'
  | 'scenario_results'
  | 'impact_reports'
  | 'provenance_events'
  | 'anchor_transactions'
  | 'verification_checks'
  | 'source_files'
  | 'world_backups'
  | 'app_notices';

export type RowIssueReason =
  | 'missing'
  | 'wrong_type'
  | 'too_short'
  | 'too_long'
  | 'bad_format'
  | 'invalid_value'
  | 'out_of_range'
  | 'nul_character'
  | 'lone_surrogate'
  | 'duplicate'
  | 'mismatch'
  | 'unknown_reference'
  | 'incomplete_import'
  | 'size_limit';

export class DataIntegrityError extends Error {
  readonly table: RowTable;
  readonly column: string;
  readonly reason: RowIssueReason;

  constructor(table: RowTable, column: string, reason: RowIssueReason) {
    super('Stored data failed an integrity check.');
    this.name = 'DataIntegrityError';
    this.table = table;
    this.column = column;
    this.reason = reason;
  }
}

export class RowValidationError extends Error {
  readonly table: RowTable;
  readonly column: string;
  readonly reason: RowIssueReason;

  constructor(table: RowTable, column: string, reason: RowIssueReason) {
    super('The data cannot be stored as submitted.');
    this.name = 'RowValidationError';
    this.table = table;
    this.column = column;
    this.reason = reason;
  }
}

/** Where a failed check is reported. One codec serves both directions. */
export interface FailSink {
  readonly table: RowTable;
  fail(column: string, reason: RowIssueReason): never;
}

export function writeSink(table: RowTable): FailSink {
  return {
    table,
    fail: (column, reason) => {
      throw new RowValidationError(table, column, reason);
    },
  };
}

export function readSink(table: RowTable): FailSink {
  return {
    table,
    fail: (column, reason) => {
      throw new DataIntegrityError(table, column, reason);
    },
  };
}
