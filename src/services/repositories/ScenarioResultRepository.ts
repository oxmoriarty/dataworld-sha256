import type { StoredScenarioResult } from '../../core/model/types';
import type { Result } from '../../core/result';
import type { FailedRecord } from './ProvenanceRepository';

/** A list load (owner decision 16.11): the readable results plus the records that were skipped. */
export interface ScenarioResultList {
  readonly results: readonly StoredScenarioResult[];
  readonly failed: readonly FailedRecord[];
}

/**
 * Persisted scenario results for one authenticated owner (bound by the factory). Results are
 * immutable (R-17.4): the same id with equal content is accepted again and returns the stored
 * record; the same id with different content is an `integrity` error and nothing is overwritten.
 * A result is deleted with its scenario or world.
 */
export interface ScenarioResultRepository {
  /**
   * Errors: `validation` (record shape, `result` not a JSON object with `format` 1, or larger
   * than 1 MiB); `not_found` (resource `scenario`) when the scenario does not exist in
   * `worldId`; `integrity` (resource `scenario_result`) when the id holds different content.
   */
  saveResult(record: StoredScenarioResult): Promise<Result<StoredScenarioResult>>;

  /** Errors: `not_found` (resource `scenario_result`). */
  getResult(id: string): Promise<Result<StoredScenarioResult>>;

  /**
   * Results of one scenario, oldest first (`computedAt`, then id). A record that fails validation
   * or decoding is left out of `results` and listed in `failed` (`invalid_record`); the call still
   * succeeds. Errors: `not_found` (resource `scenario`).
   */
  listResults(scenarioId: string): Promise<Result<ScenarioResultList>>;
}
