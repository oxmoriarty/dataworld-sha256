/**
 * Creating a provenance record (design 10.4 steps 1 to 3, R-8.1 AC1, R-8.9). Builds the payload,
 * salt, canonical JSON and hash locally, then saves the record through the repository. No wallet,
 * no chain code and no network of its own: Keccak-256 and the random source are injected, so this
 * module stays out of the viem chunk. `createdAt` of the hashed envelope comes from `now`.
 *
 * The dataset hash is always recomputed from the loaded world (R-8.5 AC2). When the world carries a
 * stored hash and the two differ, no event is created: a record would fingerprint data the user
 * did not import.
 */
import {
  computeDatasetHash,
  createDatasetSnapshotEvent,
  createEntityStateChangeEvent,
  createScenarioReportEvent,
  type CreatedEvent,
  type EventDeps,
  type OperationalState,
} from '../../core/events';
import type { ProvenanceEvent, World } from '../../core/model/types';
import { err, ok, type Result } from '../../core/result/result';
import type { AppError, ValidationError } from '../../core/result/errors';
import type { ProvenanceRepository } from '../repositories';

export type RecordDraft =
  | { readonly type: 'dataset_snapshot' }
  | {
      readonly type: 'scenario_report';
      readonly disrupted: readonly string[];
      readonly affected: readonly string[];
      readonly affectedRelationships: readonly string[];
      readonly flowTypes: readonly string[];
    }
  | {
      readonly type: 'entity_state_change';
      readonly entityKey: string;
      readonly previousState: OperationalState;
      readonly newState: OperationalState;
      readonly note?: string | undefined;
    };

export interface CreateRecordDeps extends EventDeps {
  /** Integer unix seconds. */
  readonly now: () => number;
  /** A fresh event id (UUID). */
  readonly newId: () => string;
}

export interface DatasetMismatchError {
  readonly kind: 'dataset_mismatch';
  readonly message: string;
}

export type CreateRecordError = AppError | DatasetMismatchError;

const MISMATCH: DatasetMismatchError = {
  kind: 'dataset_mismatch',
  message: 'The data of this world does not match its stored fingerprint.',
};

function build(
  draft: RecordDraft,
  datasetHash: string,
  counts: { readonly entities: number; readonly relationships: number },
  createdAt: number,
  deps: EventDeps,
): Result<CreatedEvent, ValidationError> {
  switch (draft.type) {
    case 'dataset_snapshot':
      return createDatasetSnapshotEvent(
        {
          datasetHash,
          createdAt,
          entityCount: counts.entities,
          relationshipCount: counts.relationships,
        },
        deps,
      );
    case 'scenario_report':
      return createScenarioReportEvent(
        {
          datasetHash,
          createdAt,
          disrupted: draft.disrupted,
          affected: draft.affected,
          affectedRelationships: draft.affectedRelationships,
          flowTypes: draft.flowTypes,
        },
        deps,
      );
    case 'entity_state_change':
      return createEntityStateChangeEvent(
        {
          worldDatasetHash: datasetHash,
          createdAt,
          entityKey: draft.entityKey,
          previousState: draft.previousState,
          newState: draft.newState,
          ...(draft.note === undefined ? {} : { note: draft.note }),
        },
        deps,
      );
  }
}

/** Builds and saves one record for `world`. Returns the stored event (status `local`). */
export async function createProvenanceRecord(
  repository: ProvenanceRepository,
  world: Pick<World, 'id' | 'entities' | 'relationships' | 'datasetHash'>,
  draft: RecordDraft,
  deps: CreateRecordDeps,
): Promise<Result<ProvenanceEvent, CreateRecordError>> {
  const hash = computeDatasetHash(world, deps.keccak256);
  if (!hash.ok) return hash;
  if (world.datasetHash !== undefined && world.datasetHash !== hash.value) return err(MISMATCH);
  const createdAt = deps.now();
  const created = build(
    draft,
    hash.value,
    { entities: world.entities.length, relationships: world.relationships.length },
    createdAt,
    deps,
  );
  if (!created.ok) return created;
  const event = created.value;
  const saved = await repository.appendEvent({
    id: deps.newId(),
    type: event.type,
    worldId: world.id,
    ...(event.entityKey === undefined ? {} : { entityKey: event.entityKey }),
    schemaVersion: 1,
    canonicalJson: event.canonicalJson,
    salt: event.salt,
    eventHash: event.eventHash,
  });
  return saved.ok ? ok(saved.value) : saved;
}
