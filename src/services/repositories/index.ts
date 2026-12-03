export type { ScenarioRepository } from './ScenarioRepository';
export type { LayoutRepository } from './LayoutRepository';
export type { ScenarioResultList, ScenarioResultRepository } from './ScenarioResultRepository';
export type { ReportList, ReportRepository } from './ReportRepository';
export type { WorldRepository } from './WorldRepository';
export type {
  FailedProvenanceRecord,
  FailedRecord,
  FailedRecordReason,
  ProvenanceEventFilter,
  ProvenanceList,
  ProvenanceRepository,
} from './ProvenanceRepository';

import type { LayoutRepository } from './LayoutRepository';
import type { ProvenanceRepository } from './ProvenanceRepository';
import type { ReportRepository } from './ReportRepository';
import type { ScenarioResultRepository } from './ScenarioResultRepository';
import type { ScenarioRepository } from './ScenarioRepository';
import type { WorldRepository } from './WorldRepository';

/** The repositories of one owner. */
export interface RepositorySet {
  readonly worlds: WorldRepository;
  readonly scenarios: ScenarioRepository;
  readonly results: ScenarioResultRepository;
  readonly reports: ReportRepository;
  readonly layouts: LayoutRepository;
  readonly provenance: ProvenanceRepository;
}
