import type { StoredReport } from '../../core/model/types';
import type { Result } from '../../core/result';

/**
 * Persisted impact reports for one authenticated owner (bound by the factory). A report is tied
 * to a stored scenario result (R-7.5 AC2). Reports are immutable, like results: the same id with
 * equal content is accepted again; different content under the same id is an `integrity` error.
 * A report is deleted with its result, scenario or world.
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

  /** Reports of one world, oldest first (`createdAt`, then id). Errors: `not_found` (resource `world`). */
  listReports(worldId: string): Promise<Result<readonly StoredReport[]>>;
}
