import type { StoredReport } from '../../core/model/types';
import type { Result } from '../../core/result';
import type { FailedRecord } from './ProvenanceRepository';

/** A list load (owner decision 16.11): the readable reports plus the records that were skipped. */
export interface ReportList {
  readonly reports: readonly StoredReport[];
  readonly failed: readonly FailedRecord[];
}

/**
 * Persisted impact reports for one authenticated owner (bound by the factory). A report is tied
 * to a stored scenario result (R-7.5 AC2). Reports are immutable, like results: the same id with
 * equal content is accepted again; different content under the same id is an `integrity` error.
 * A report is deleted on its own, or with its result, scenario or world.
 */
export interface ReportRepository {
  /**
   * Errors: `validation` (record shape, `report` not a JSON object with `format` 1, or larger
   * than 1 MiB); `not_found` (resource `scenario_result`) when no such result exists in
   * `worldId`; `integrity` (resource `impact_report`) when the id holds different content.
   */
  saveReport(record: StoredReport): Promise<Result<StoredReport>>;

  /** Errors: `not_found` (resource `impact_report`). */
  getReport(id: string): Promise<Result<StoredReport>>;

  /**
   * Reports of one world, oldest first (`createdAt`, then id). A record that fails validation or
   * decoding is left out of `reports` and listed in `failed` (`invalid_record`); the call still
   * succeeds. Errors: `not_found` (resource `world`).
   */
  listReports(worldId: string): Promise<Result<ReportList>>;

  /**
   * Deletes one report. The scenario result it was built from is kept. Works for a report that
   * was left out of a list as unreadable. Errors: `not_found` (resource `impact_report`).
   */
  deleteReport(id: string): Promise<Result<void>>;
}
