/**
 * Event creation (R-8.1 AC1, R-8.3, R-8.4): payload, salt, canonical JSON and hash, all local.
 * No wallet, no network, no clock and no random source of its own: `createdAt` (integer unix
 * seconds), `keccak256` and `randomBytes` come from the caller.
 *
 * The result holds exactly what the event record needs (type, optional entityKey, createdAt,
 * canonical JSON text, salt, eventHash). Ids and worldId belong to the repository layer and are
 * deliberately not part of the hashed envelope (R-8.2). Only `eventHash` is ever public (R-8.6);
 * this module has no chain code.
 */
import { err, ok, type Result } from '../result/result';
import type { ValidationError } from '../result/errors';
import {
  buildEnvelope,
  canonicalizeEnvelope,
  type EventEnvelope,
  type EventType,
  type Hex32,
} from './envelope';
import { generateSalt, hashCanonicalJson, type Keccak256, type RandomBytes } from './hash';
import {
  buildDatasetSnapshotData,
  buildEntityStateChangeData,
  buildScenarioReportData,
  type DatasetSnapshotInput,
  type EntityStateChangeInput,
  type ScenarioReportInput,
} from './payloads';

export interface EventDeps {
  readonly keccak256: Keccak256;
  readonly randomBytes: RandomBytes;
}

export interface CreatedEvent {
  readonly type: EventType;
  /** Present for entity_state_change only. */
  readonly entityKey?: string;
  readonly createdAt: number;
  readonly canonicalJson: string;
  readonly salt: Hex32;
  readonly eventHash: Hex32;
}

export interface SealInput {
  readonly type: EventType;
  readonly worldDatasetHash: string;
  readonly createdAt: number;
  readonly salt: string;
  readonly data: object;
}

/** Builds the envelope for already-built data and a given salt, then canonicalizes and hashes. */
export function sealEvent(
  input: SealInput,
  keccak256: Keccak256,
): Result<{ envelope: EventEnvelope; canonicalJson: string; eventHash: Hex32 }, ValidationError> {
  const envelope = buildEnvelope(input);
  if (!envelope.ok) return envelope;
  const canonicalJson = canonicalizeEnvelope(envelope.value);
  if (!canonicalJson.ok) return canonicalJson;
  const eventHash = hashCanonicalJson(canonicalJson.value, keccak256);
  if (!eventHash.ok) return eventHash;
  return ok({
    envelope: envelope.value,
    canonicalJson: canonicalJson.value,
    eventHash: eventHash.value,
  });
}

interface Common {
  readonly worldDatasetHash: string;
  readonly createdAt: number;
}

function create(
  type: EventType,
  common: Common,
  data: object,
  entityKey: string | undefined,
  deps: EventDeps,
): Result<CreatedEvent, ValidationError> {
  const salt = generateSalt(deps.randomBytes);
  if (!salt.ok) return salt;
  const sealed = sealEvent(
    {
      type,
      worldDatasetHash: common.worldDatasetHash,
      createdAt: common.createdAt,
      salt: salt.value,
      data,
    },
    deps.keccak256,
  );
  if (!sealed.ok) return err(sealed.error);
  return ok({
    type,
    ...(entityKey === undefined ? {} : { entityKey }),
    createdAt: common.createdAt,
    canonicalJson: sealed.value.canonicalJson,
    salt: salt.value,
    eventHash: sealed.value.eventHash,
  });
}

/** `datasetHash` is used both as the envelope's worldDatasetHash and inside `data`. */
export function createScenarioReportEvent(
  input: ScenarioReportInput & { readonly createdAt: number },
  deps: EventDeps,
): Result<CreatedEvent, ValidationError> {
  const data = buildScenarioReportData(input);
  if (!data.ok) return data;
  return create(
    'scenario_report',
    { worldDatasetHash: data.value.datasetHash, createdAt: input.createdAt },
    data.value,
    undefined,
    deps,
  );
}

export function createEntityStateChangeEvent(
  input: EntityStateChangeInput & Common,
  deps: EventDeps,
): Result<CreatedEvent, ValidationError> {
  const data = buildEntityStateChangeData(input);
  if (!data.ok) return data;
  return create(
    'entity_state_change',
    { worldDatasetHash: input.worldDatasetHash, createdAt: input.createdAt },
    data.value,
    data.value.entityKey,
    deps,
  );
}

export function createDatasetSnapshotEvent(
  input: DatasetSnapshotInput & { readonly createdAt: number },
  deps: EventDeps,
): Result<CreatedEvent, ValidationError> {
  const data = buildDatasetSnapshotData(input);
  if (!data.ok) return data;
  return create(
    'dataset_snapshot',
    { worldDatasetHash: data.value.datasetHash, createdAt: input.createdAt },
    data.value,
    undefined,
    deps,
  );
}
