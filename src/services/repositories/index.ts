export type { ScenarioRepository } from './ScenarioRepository';
export type { WorldRepository } from './WorldRepository';
export type { ProvenanceEventFilter, ProvenanceRepository } from './ProvenanceRepository';

import type { ProvenanceRepository } from './ProvenanceRepository';
import type { ScenarioRepository } from './ScenarioRepository';
import type { WorldRepository } from './WorldRepository';

/** The repositories of one owner. */
export interface RepositorySet {
  readonly worlds: WorldRepository;
  readonly scenarios: ScenarioRepository;
  readonly provenance: ProvenanceRepository;
}
