import type { NewScenario, Scenario, ScenarioPatch } from '../../core/model/types';
import type { Result } from '../../core/result';

/** Scenarios for one authenticated owner (bound by the factory). */
export interface ScenarioRepository {
  /**
   * Stores a new scenario with `revision` 1.
   * Errors: `validation` (including a change that targets an entity key absent from the world);
   * `not_found` (resource `world`) when the world is missing; `conflict` (`already_exists`)
   * when the id is taken.
   */
  createScenario(scenario: NewScenario): Promise<Result<Scenario>>;

  /** Errors: `not_found`. */
  getScenario(id: string): Promise<Result<Scenario>>;

  /** Scenarios of one world in creation order. Errors: `not_found` (resource `world`). */
  listScenarios(worldId: string): Promise<Result<readonly Scenario[]>>;

  /**
   * Applies a patch and increments `revision` by one.
   * Errors: `validation` (including unknown entity keys); `not_found`;
   * `conflict` (`revision_mismatch`).
   */
  updateScenario(
    id: string,
    patch: ScenarioPatch,
    expectedRevision: number,
  ): Promise<Result<Scenario>>;

  /** Errors: `not_found`. */
  deleteScenario(id: string): Promise<Result<void>>;
}
