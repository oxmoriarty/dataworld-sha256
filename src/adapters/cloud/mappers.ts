/**
 * Row mappers between core types and database rows (design 4.5, R-3.2 AC4, R-19.3 AC3).
 *
 * Every `*ToRow` validates what it is about to send and throws `RowValidationError` before any
 * request is made. Every `*FromRow` validates what it read (types, lengths, hex formats, enums,
 * dates, ownership) and throws `DataIntegrityError`. Rows read from the cloud are untrusted.
 *
 * Insert rows omit `user_id`, `updated_at` and server-managed columns: the database fills them
 * (`user_id default auth.uid()`, triggers for `revision`). Read rows must carry `user_id`.
 *
 * Tables with no core model yet are intentionally not mapped here (no invented types):
 * source_files and world_backups (P16.11 and P16.14), app_notices (P16.13).
 */
import type {
  Address,
  AnchorTx,
  Entity,
  Hex,
  JsonObject,
  NewProvenanceEvent,
  NewScenario,
  NewWorld,
  ProvenanceEvent,
  ProvenanceEventType,
  Receipt,
  ReceiptUpdate,
  Relationship,
  Scenario,
  ScenarioChange,
  ScenarioPatch,
  StoredLayout,
  StoredPositions,
  StoredReport,
  StoredScenarioResult,
  TerminalReceipt,
  VerificationCheck,
  World,
  WorldMetadataPatch,
  WorldSummary,
} from '../../core/model/types';
import {
  CANONICAL_JSON_MAX_BYTES,
  CHANGES_JSONB_MAX_BYTES,
  POSITIONS_JSONB_MAX_BYTES,
  attributes,
  bigintText,
  bool,
  column,
  exact,
  hex,
  int,
  isRecord,
  jsonbTextBytes,
  msToTimestamp,
  nullProto,
  oneOf,
  optBigintText,
  optStr,
  optUuid,
  ownValue,
  setOwn,
  str,
  stringArray,
  timestampToMs,
  utf8Bytes,
  uuid,
  type Rec,
} from './rowCodec';
import { readSink, writeSink, type FailSink, type RowTable } from './rowErrors';

const CHAIN_ID = 84532;
/** `octet_length(result::text)` and `octet_length(report::text)` checks of migration 0001. */
const RECORD_JSONB_MAX_BYTES = 1048576;
const EVENT_TYPES: readonly ProvenanceEventType[] = [
  'scenario_report',
  'entity_state_change',
  'dataset_snapshot',
];
const RECEIPTS: readonly Receipt[] = ['pending', 'success', 'reverted', 'dropped'];
const TERMINAL: readonly TerminalReceipt[] = ['success', 'reverted', 'dropped'];
const CHECK_RESULTS: readonly VerificationCheck['result'][] = ['match', 'mismatch', 'not_found'];

/** Options for reads. `userId`, when given, must equal the `user_id` of every row. */
export interface ReadOptions {
  readonly userId?: string;
}

function owner(s: FailSink, row: Rec, opts: ReadOptions): string {
  const id = uuid(s, 'user_id', column(s, row, 'user_id'));
  if (opts.userId !== undefined && id !== opts.userId) return s.fail('user_id', 'mismatch');
  return id;
}

function rowRecord(s: FailSink, row: unknown): Rec {
  return isRecord(row) ? row : s.fail('row', 'wrong_type');
}

// ---------------------------------------------------------------------------------------------
// worlds, entities, relationships
// ---------------------------------------------------------------------------------------------

export interface WorldInsertRow {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly source_label: string;
  readonly is_synthetic: boolean;
  readonly schema_version: 1;
  readonly flow_types: string[];
  readonly entity_count: number;
  readonly relationship_count: number;
  /** The insert policy only accepts `uploading`. */
  readonly import_status: 'uploading';
  /** Only present when the input carries them (a restore). Normal inserts leave them to the server. */
  readonly revision?: number;
  readonly created_at?: string;
}

export interface WorldCompletionRow {
  readonly import_status: 'complete';
  readonly dataset_hash: Hex;
  readonly entity_count: number;
  readonly relationship_count: number;
}

export interface EntityInsertRow {
  readonly world_id: string;
  readonly key: string;
  readonly type: string;
  readonly type_label: string;
  readonly name: string;
  readonly description: string | null;
  readonly attributes: Record<string, string>;
}

export interface RelationshipInsertRow {
  readonly world_id: string;
  readonly key: string;
  readonly source_key: string;
  readonly destination_key: string;
  readonly type: string;
  readonly type_label: string;
  readonly attributes: Record<string, string>;
}

export interface WorldInsertRows {
  readonly world: WorldInsertRow;
  readonly entities: EntityInsertRow[];
  readonly relationships: RelationshipInsertRow[];
  /** The final update that marks the import complete. Absent when the input has no dataset hash. */
  readonly completion?: WorldCompletionRow;
}

export interface StoredWorldRows {
  readonly world: unknown;
  readonly entities: readonly unknown[];
  readonly relationships: readonly unknown[];
}

export type WorldInput = NewWorld & { readonly revision?: number; readonly createdAt?: number };

export function entityToRow(worldId: string, e: Entity): EntityInsertRow {
  const s = writeSink('entities');
  return {
    world_id: uuid(s, 'world_id', worldId),
    key: str(s, 'key', e.key, 1, 200),
    type: str(s, 'type', e.type, 1, 1000),
    type_label: str(s, 'type_label', e.typeLabel, 1, 1000),
    name: str(s, 'name', e.name, 1, 1000),
    description: optStr(s, 'description', e.description, 1000) ?? null,
    attributes: attributes(s, 'attributes', e.attributes),
  };
}

export function relationshipToRow(worldId: string, r: Relationship): RelationshipInsertRow {
  const s = writeSink('relationships');
  return {
    world_id: uuid(s, 'world_id', worldId),
    key: str(s, 'key', r.key, 1, 200),
    source_key: str(s, 'source_key', r.source, 1, 200),
    destination_key: str(s, 'destination_key', r.destination, 1, 200),
    type: str(s, 'type', r.type, 1, 1000),
    type_label: str(s, 'type_label', r.typeLabel, 1, 1000),
    attributes: attributes(s, 'attributes', r.attributes),
  };
}

function worldInsertRow(s: FailSink, w: WorldInput): WorldInsertRow {
  exact(s, 'schema_version', w.schemaVersion, 1);
  const base: WorldInsertRow = {
    id: uuid(s, 'id', w.id),
    name: str(s, 'name', w.name, 1, 120),
    description: optStr(s, 'description', w.description, 2000) ?? null,
    source_label: str(s, 'source_label', w.sourceLabel, 1, 200),
    is_synthetic: bool(s, 'is_synthetic', w.isSynthetic),
    schema_version: 1,
    flow_types: stringArray(s, 'flow_types', w.flowTypes),
    entity_count: w.entities.length,
    relationship_count: w.relationships.length,
    import_status: 'uploading',
  };
  return {
    ...base,
    ...(w.revision === undefined ? {} : { revision: int(s, 'revision', w.revision, 1) }),
    ...(w.createdAt === undefined
      ? {}
      : { created_at: msToTimestamp(s, 'created_at', w.createdAt) }),
  };
}

/** The `uploading` row, the counts the client declares, and the completion update. */
export function toRows(world: WorldInput): WorldInsertRows {
  const s = writeSink('worlds');
  const row = worldInsertRow(s, world);
  const entities = world.entities.map((e) => entityToRow(world.id, e));
  const relationships = world.relationships.map((r) => relationshipToRow(world.id, r));
  const seen = new Set<string>();
  for (const e of entities) {
    if (seen.has(e.key)) return writeSink('entities').fail('key', 'duplicate');
    seen.add(e.key);
  }
  const relKeys = new Set<string>();
  for (const r of relationships) {
    if (relKeys.has(r.key)) return writeSink('relationships').fail('key', 'duplicate');
    relKeys.add(r.key);
    if (!seen.has(r.source_key))
      return writeSink('relationships').fail('source_key', 'unknown_reference');
    if (!seen.has(r.destination_key)) {
      return writeSink('relationships').fail('destination_key', 'unknown_reference');
    }
  }
  const completion: WorldCompletionRow | undefined =
    world.datasetHash === undefined
      ? undefined
      : {
          import_status: 'complete',
          dataset_hash: hex(s, 'dataset_hash', world.datasetHash, 32),
          entity_count: entities.length,
          relationship_count: relationships.length,
        };
  return { world: row, entities, relationships, ...(completion ? { completion } : {}) };
}

/** The columns `authenticated` may update on `worlds` while keeping the import columns unchanged. */
export function worldPatchToRow(patch: WorldMetadataPatch): {
  name?: string;
  description?: string | null;
  flow_types?: string[];
} {
  const s = writeSink('worlds');
  return {
    ...(patch.name === undefined ? {} : { name: str(s, 'name', patch.name, 1, 120) }),
    ...(patch.description === undefined
      ? {}
      : {
          description:
            patch.description === null
              ? null
              : (optStr(s, 'description', patch.description, 2000) ?? null),
        }),
    ...(patch.flowTypes === undefined
      ? {}
      : { flow_types: stringArray(s, 'flow_types', patch.flowTypes) }),
  };
}

export function entityFromRow(
  row: unknown,
  expectedWorldId?: string,
  opts: ReadOptions = {},
): Entity {
  const s = readSink('entities');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  const worldId = uuid(s, 'world_id', column(s, r, 'world_id'));
  if (expectedWorldId !== undefined && worldId !== expectedWorldId) {
    return s.fail('world_id', 'mismatch');
  }
  const description = optStr(s, 'description', column(s, r, 'description'), 1000);
  return {
    key: str(s, 'key', column(s, r, 'key'), 1, 200),
    type: str(s, 'type', column(s, r, 'type'), 1, 1000),
    typeLabel: str(s, 'type_label', column(s, r, 'type_label'), 1, 1000),
    name: str(s, 'name', column(s, r, 'name'), 1, 1000),
    ...(description === undefined ? {} : { description }),
    attributes: attributes(s, 'attributes', column(s, r, 'attributes')),
  };
}

export function relationshipFromRow(
  row: unknown,
  expectedWorldId?: string,
  opts: ReadOptions = {},
): Relationship {
  const s = readSink('relationships');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  const worldId = uuid(s, 'world_id', column(s, r, 'world_id'));
  if (expectedWorldId !== undefined && worldId !== expectedWorldId) {
    return s.fail('world_id', 'mismatch');
  }
  return {
    key: str(s, 'key', column(s, r, 'key'), 1, 200),
    type: str(s, 'type', column(s, r, 'type'), 1, 1000),
    typeLabel: str(s, 'type_label', column(s, r, 'type_label'), 1, 1000),
    source: str(s, 'source_key', column(s, r, 'source_key'), 1, 200),
    destination: str(s, 'destination_key', column(s, r, 'destination_key'), 1, 200),
    attributes: attributes(s, 'attributes', column(s, r, 'attributes')),
  };
}

function worldHeader(
  row: unknown,
  opts: ReadOptions,
): { readonly userId: string; readonly summary: WorldSummary } {
  const s = readSink('worlds');
  const r = rowRecord(s, row);
  const userId = owner(s, r, opts);
  const id = uuid(s, 'id', column(s, r, 'id'));
  const status = oneOf(s, 'import_status', column(s, r, 'import_status'), [
    'uploading',
    'complete',
  ]);
  if (status !== 'complete') return s.fail('import_status', 'incomplete_import');
  const schemaVersion = exact(s, 'schema_version', column(s, r, 'schema_version'), 1);
  const description = optStr(s, 'description', column(s, r, 'description'), 2000);
  const datasetHash = hex(s, 'dataset_hash', column(s, r, 'dataset_hash'), 32);
  const summary: WorldSummary = {
    id,
    name: str(s, 'name', column(s, r, 'name'), 1, 120),
    ...(description === undefined ? {} : { description }),
    sourceLabel: str(s, 'source_label', column(s, r, 'source_label'), 1, 200),
    isSynthetic: bool(s, 'is_synthetic', column(s, r, 'is_synthetic')),
    schemaVersion,
    flowTypes: stringArray(s, 'flow_types', column(s, r, 'flow_types')),
    datasetHash,
    createdAt: timestampToMs(s, 'created_at', column(s, r, 'created_at')),
    revision: int(s, 'revision', column(s, r, 'revision'), 1),
    entityCount: int(s, 'entity_count', column(s, r, 'entity_count'), 0),
    relationshipCount: int(s, 'relationship_count', column(s, r, 'relationship_count'), 0),
  };
  return { userId, summary };
}

/** A summary from a `worlds` row. Only `complete` worlds are readable (R-14.4 AC3). */
export function worldSummaryFromRow(row: unknown, opts: ReadOptions = {}): WorldSummary {
  return worldHeader(row, opts).summary;
}

/** The full world from its rows. Counts, ownership and references must all agree. */
export function fromRows(rows: StoredWorldRows, opts: ReadOptions = {}): World {
  const { userId, summary: header } = worldHeader(rows.world, opts);
  const { entityCount, relationshipCount, ...rest } = header;
  const sub: ReadOptions = { userId };
  const entities = rows.entities.map((e) => entityFromRow(e, header.id, sub));
  const relationships = rows.relationships.map((r) => relationshipFromRow(r, header.id, sub));
  const s = readSink('worlds');
  if (entities.length !== entityCount) return s.fail('entity_count', 'mismatch');
  if (relationships.length !== relationshipCount) return s.fail('relationship_count', 'mismatch');
  const keys = new Set<string>();
  for (const e of entities) {
    if (keys.has(e.key)) return readSink('entities').fail('key', 'duplicate');
    keys.add(e.key);
  }
  const relKeys = new Set<string>();
  for (const r of relationships) {
    if (relKeys.has(r.key)) return readSink('relationships').fail('key', 'duplicate');
    relKeys.add(r.key);
    if (!keys.has(r.source))
      return readSink('relationships').fail('source_key', 'unknown_reference');
    if (!keys.has(r.destination)) {
      return readSink('relationships').fail('destination_key', 'unknown_reference');
    }
  }
  return { ...rest, entities, relationships };
}

// ---------------------------------------------------------------------------------------------
// world_layouts
// ---------------------------------------------------------------------------------------------

export interface LayoutRow {
  readonly world_id: string;
  readonly positions: Record<string, [number, number]>;
}

function positionsValue(
  s: FailSink,
  name: string,
  v: unknown,
  direction: 'write' | 'read',
): Record<string, [number, number]> {
  if (!isRecord(v)) return s.fail(name, 'wrong_type');
  const out = nullProto<[number, number]>();
  for (const key of Object.keys(v)) {
    str(s, name, key, 1, 200);
    const pair = ownValue(v, key).value;
    if (!Array.isArray(pair) || pair.length !== 2) return s.fail(name, 'wrong_type');
    const [x, y] = pair as unknown[];
    if (typeof x !== 'number' || typeof y !== 'number') return s.fail(name, 'wrong_type');
    if (!Number.isFinite(x) || !Number.isFinite(y)) return s.fail(name, 'invalid_value');
    // JSON has no negative zero; normalize it here so the round trip is exact.
    setOwn(out, key, direction === 'write' ? [x + 0, y + 0] : [x, y]);
  }
  if (jsonbTextBytes(out) > POSITIONS_JSONB_MAX_BYTES) return s.fail(name, 'size_limit');
  return out;
}

/** Layout positions as a row for insert or update (`-0` becomes `0`). */
export function layoutToRow(worldId: string, positions: StoredPositions): LayoutRow {
  const s = writeSink('world_layouts');
  return {
    world_id: uuid(s, 'world_id', worldId),
    positions: positionsValue(s, 'positions', positions, 'write'),
  };
}

export function layoutFromRow(row: unknown, opts: ReadOptions = {}): StoredLayout {
  const s = readSink('world_layouts');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  const worldId = uuid(s, 'world_id', column(s, r, 'world_id'));
  const revision = int(s, 'revision', column(s, r, 'revision'), 1);
  const positions = positionsValue(s, 'positions', column(s, r, 'positions'), 'read');
  const prevPositions = column(s, r, 'previous_positions');
  const prevRevision = column(s, r, 'previous_revision');
  const hasPrevPositions = prevPositions !== null && prevPositions !== undefined;
  const hasPrevRevision = prevRevision !== null && prevRevision !== undefined;
  if (hasPrevPositions !== hasPrevRevision) return s.fail('previous_revision', 'mismatch');
  if (!hasPrevPositions) return { worldId, positions, revision };
  const previousRevision = int(s, 'previous_revision', prevRevision, 1);
  if (previousRevision >= revision) return s.fail('previous_revision', 'mismatch');
  return {
    worldId,
    positions,
    revision,
    previous: {
      positions: positionsValue(s, 'previous_positions', prevPositions, 'read'),
      revision: previousRevision,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// scenarios
// ---------------------------------------------------------------------------------------------

export interface ScenarioInsertRow {
  readonly id: string;
  readonly world_id: string;
  readonly name: string;
  readonly changes: { kind: 'set_state'; entityKey: string; state: 'offline' }[];
  readonly flow_types: string[];
}

function changesValue(
  s: FailSink,
  name: string,
  v: unknown,
): { kind: 'set_state'; entityKey: string; state: 'offline' }[] {
  if (!Array.isArray(v)) return s.fail(name, 'wrong_type');
  const out = (v as unknown[]).map((c) => {
    if (!isRecord(c)) return s.fail(name, 'wrong_type');
    const kind = oneOf(s, name, ownValue(c, 'kind').value, ['set_state']);
    const state = oneOf(s, name, ownValue(c, 'state').value, ['offline']);
    return { kind, entityKey: str(s, name, ownValue(c, 'entityKey').value, 1, 200), state };
  });
  if (jsonbTextBytes(out) > CHANGES_JSONB_MAX_BYTES) return s.fail(name, 'size_limit');
  return out;
}

export function scenarioToRow(sc: NewScenario): ScenarioInsertRow {
  const s = writeSink('scenarios');
  return {
    id: uuid(s, 'id', sc.id),
    world_id: uuid(s, 'world_id', sc.worldId),
    name: str(s, 'name', sc.name, 1, 120),
    changes: changesValue(s, 'changes', sc.changes),
    flow_types: stringArray(s, 'flow_types', sc.flowTypes),
  };
}

export function scenarioPatchToRow(patch: ScenarioPatch): {
  name?: string;
  changes?: ScenarioChange[];
  flow_types?: string[];
} {
  const s = writeSink('scenarios');
  return {
    ...(patch.name === undefined ? {} : { name: str(s, 'name', patch.name, 1, 120) }),
    ...(patch.changes === undefined ? {} : { changes: changesValue(s, 'changes', patch.changes) }),
    ...(patch.flowTypes === undefined
      ? {}
      : { flow_types: stringArray(s, 'flow_types', patch.flowTypes) }),
  };
}

export function scenarioFromRow(row: unknown, opts: ReadOptions = {}): Scenario {
  const s = readSink('scenarios');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  return {
    id: uuid(s, 'id', column(s, r, 'id')),
    worldId: uuid(s, 'world_id', column(s, r, 'world_id')),
    name: str(s, 'name', column(s, r, 'name'), 1, 120),
    changes: changesValue(s, 'changes', column(s, r, 'changes')),
    flowTypes: stringArray(s, 'flow_types', column(s, r, 'flow_types')),
    revision: int(s, 'revision', column(s, r, 'revision'), 1),
  };
}

// ---------------------------------------------------------------------------------------------
// scenario_results, impact_reports (design 16.7)
// ---------------------------------------------------------------------------------------------

/** The `result` and `report` columns: a JSON object, `format` 1, at most 1 MiB as `jsonb::text`. */
function recordJson(s: FailSink, name: string, v: unknown): JsonObject {
  if (!isRecord(v)) return s.fail(name, 'wrong_type');
  if (ownValue(v, 'format').value !== 1) return s.fail(name, 'invalid_value');
  if (jsonbTextBytes(v) > RECORD_JSONB_MAX_BYTES) return s.fail(name, 'size_limit');
  return v as JsonObject;
}

export interface ScenarioResultInsertRow {
  readonly id: string;
  readonly scenario_id: string;
  readonly world_id: string;
  readonly dataset_hash: Hex;
  readonly result: JsonObject;
  readonly computed_at: string;
}

export function scenarioResultToRow(r: StoredScenarioResult): ScenarioResultInsertRow {
  const s = writeSink('scenario_results');
  return {
    id: uuid(s, 'id', r.id),
    scenario_id: uuid(s, 'scenario_id', r.scenarioId),
    world_id: uuid(s, 'world_id', r.worldId),
    dataset_hash: hex(s, 'dataset_hash', r.datasetHash, 32),
    result: recordJson(s, 'result', r.result),
    computed_at: msToTimestamp(s, 'computed_at', r.computedAt),
  };
}

export function scenarioResultFromRow(row: unknown, opts: ReadOptions = {}): StoredScenarioResult {
  const s = readSink('scenario_results');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  return {
    id: uuid(s, 'id', column(s, r, 'id')),
    worldId: uuid(s, 'world_id', column(s, r, 'world_id')),
    scenarioId: uuid(s, 'scenario_id', column(s, r, 'scenario_id')),
    datasetHash: hex(s, 'dataset_hash', column(s, r, 'dataset_hash'), 32),
    computedAt: timestampToMs(s, 'computed_at', column(s, r, 'computed_at')),
    result: recordJson(s, 'result', column(s, r, 'result')),
  };
}

export interface ReportInsertRow {
  readonly id: string;
  readonly scenario_result_id: string;
  readonly world_id: string;
  readonly report: JsonObject;
  readonly created_at: string;
}

export function reportToRow(r: StoredReport): ReportInsertRow {
  const s = writeSink('impact_reports');
  return {
    id: uuid(s, 'id', r.id),
    scenario_result_id: uuid(s, 'scenario_result_id', r.scenarioResultId),
    world_id: uuid(s, 'world_id', r.worldId),
    report: recordJson(s, 'report', r.report),
    created_at: msToTimestamp(s, 'created_at', r.createdAt),
  };
}

export function reportFromRow(row: unknown, opts: ReadOptions = {}): StoredReport {
  const s = readSink('impact_reports');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  return {
    id: uuid(s, 'id', column(s, r, 'id')),
    worldId: uuid(s, 'world_id', column(s, r, 'world_id')),
    scenarioResultId: uuid(s, 'scenario_result_id', column(s, r, 'scenario_result_id')),
    createdAt: timestampToMs(s, 'created_at', column(s, r, 'created_at')),
    report: recordJson(s, 'report', column(s, r, 'report')),
  };
}

// ---------------------------------------------------------------------------------------------
// provenance_events, anchor_transactions, verification_checks
// ---------------------------------------------------------------------------------------------

export interface EventInsertRow {
  readonly id: string;
  readonly world_id: string | null;
  readonly entity_key: string | null;
  readonly event_type: ProvenanceEventType;
  readonly schema_version: 1;
  readonly canonical_json: string;
  readonly salt: Hex;
  readonly event_hash: Hex;
}

function canonicalJsonValue(s: FailSink, v: unknown): string {
  const text = str(s, 'canonical_json', v, 1, Number.MAX_SAFE_INTEGER);
  if (utf8Bytes(text) > CANONICAL_JSON_MAX_BYTES) return s.fail('canonical_json', 'size_limit');
  return text;
}

export function eventToRow(e: NewProvenanceEvent): EventInsertRow {
  const s = writeSink('provenance_events');
  exact(s, 'schema_version', e.schemaVersion, 1);
  return {
    id: uuid(s, 'id', e.id),
    world_id: optUuid(s, 'world_id', e.worldId),
    entity_key: e.entityKey === undefined ? null : str(s, 'entity_key', e.entityKey, 1, 200),
    event_type: oneOf(s, 'event_type', e.type, EVENT_TYPES),
    schema_version: 1,
    canonical_json: canonicalJsonValue(s, e.canonicalJson),
    salt: hex(s, 'salt', e.salt, 32),
    event_hash: hex(s, 'event_hash', e.eventHash, 32),
  };
}

export interface AnchorTxInsertRow {
  readonly id: string;
  readonly event_id: string;
  readonly chain_id: 84532;
  readonly contract_address: Address;
  readonly submitter_address: Address;
  readonly tx_hash: Hex;
  readonly submitted_at: string;
  /** The insert policy only accepts `pending`; a terminal receipt is a second step. */
  readonly receipt: 'pending';
  readonly restored: boolean;
}

export interface ReceiptRow {
  readonly receipt: TerminalReceipt;
  readonly block_number?: string;
}

export interface AnchorTxRows {
  readonly insert: AnchorTxInsertRow;
  /** Present when the transaction already has a terminal receipt (a restore). */
  readonly settle?: ReceiptRow;
}

export function receiptUpdateToRow(update: ReceiptUpdate): ReceiptRow {
  const s = writeSink('anchor_transactions');
  return {
    receipt: oneOf(s, 'receipt', update.receipt, TERMINAL),
    ...(update.blockNumber === undefined
      ? {}
      : { block_number: bigintText(s, 'block_number', update.blockNumber) }),
  };
}

export function anchorTxToRows(eventId: string, tx: AnchorTx): AnchorTxRows {
  const s = writeSink('anchor_transactions');
  exact(s, 'chain_id', tx.chainId, CHAIN_ID);
  const receipt = oneOf(s, 'receipt', tx.receipt, RECEIPTS);
  const blockNumber = optBigintText(s, 'block_number', tx.blockNumber);
  if (receipt === 'pending' && blockNumber !== undefined) s.fail('block_number', 'invalid_value');
  if (tx.restored !== undefined && typeof tx.restored !== 'boolean')
    s.fail('restored', 'wrong_type');
  // Defence in depth (core validateAnchorTx rejects this first): a restored transaction must not
  // be written as confirmed, neither by the insert nor by the settle update that follows it.
  if (tx.restored === true && receipt !== 'pending') s.fail('receipt', 'invalid_value');
  const insert: AnchorTxInsertRow = {
    id: uuid(s, 'id', tx.id),
    event_id: uuid(s, 'event_id', eventId),
    chain_id: CHAIN_ID,
    contract_address: hex(s, 'contract_address', tx.contract, 20),
    submitter_address: hex(s, 'submitter_address', tx.submitter, 20),
    tx_hash: hex(s, 'tx_hash', tx.txHash, 32),
    submitted_at: msToTimestamp(s, 'submitted_at', tx.submittedAt),
    receipt: 'pending',
    restored: tx.restored === true,
  };
  if (receipt === 'pending') return { insert };
  return {
    insert,
    settle: { receipt, ...(blockNumber === undefined ? {} : { block_number: blockNumber }) },
  };
}

/** `restored` is present only when true: absent means a transaction made in this environment. */
export function anchorTxFromRow(row: unknown, opts: ReadOptions = {}): AnchorTx {
  const s = readSink('anchor_transactions');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  const chainId = exact(s, 'chain_id', column(s, r, 'chain_id'), CHAIN_ID);
  const receipt = oneOf(s, 'receipt', column(s, r, 'receipt'), RECEIPTS);
  const blockNumber = optBigintText(s, 'block_number', column(s, r, 'block_number'));
  if (receipt === 'pending' && blockNumber !== undefined) return s.fail('block_number', 'mismatch');
  const restored = bool(s, 'restored', column(s, r, 'restored'));
  return {
    id: uuid(s, 'id', column(s, r, 'id')),
    txHash: hex(s, 'tx_hash', column(s, r, 'tx_hash'), 32),
    chainId: chainId,
    contract: hex(s, 'contract_address', column(s, r, 'contract_address'), 20),
    submitter: hex(s, 'submitter_address', column(s, r, 'submitter_address'), 20),
    submittedAt: timestampToMs(s, 'submitted_at', column(s, r, 'submitted_at')),
    receipt,
    ...(blockNumber === undefined ? {} : { blockNumber }),
    ...(restored ? { restored: true } : {}),
  };
}

export interface VerificationInsertRow {
  readonly id: string;
  readonly event_id: string;
  readonly checked_at: string;
  readonly chain_id: 84532;
  readonly contract_address: Address;
  readonly submitter_address: Address;
  readonly block_number: string;
  readonly result: VerificationCheck['result'];
  readonly onchain_timestamp: string | null;
  readonly restored: boolean;
}

/** An absent `restored` is stored as `false`: the check was made in this environment. */
export function verificationToRow(eventId: string, c: VerificationCheck): VerificationInsertRow {
  const s = writeSink('verification_checks');
  exact(s, 'chain_id', c.chainId, CHAIN_ID);
  if (c.restored !== undefined && typeof c.restored !== 'boolean') s.fail('restored', 'wrong_type');
  return {
    id: uuid(s, 'id', c.id),
    event_id: uuid(s, 'event_id', eventId),
    checked_at: msToTimestamp(s, 'checked_at', c.checkedAt),
    chain_id: CHAIN_ID,
    contract_address: hex(s, 'contract_address', c.contract, 20),
    submitter_address: hex(s, 'submitter_address', c.submitter, 20),
    block_number: bigintText(s, 'block_number', c.blockNumber),
    result: oneOf(s, 'result', c.result, CHECK_RESULTS),
    onchain_timestamp: optBigintText(s, 'onchain_timestamp', c.onchainTimestamp) ?? null,
    restored: c.restored === true,
  };
}

/** `restored` is always explicit on a stored check. */
export function verificationFromRow(row: unknown, opts: ReadOptions = {}): VerificationCheck {
  const s = readSink('verification_checks');
  const r = rowRecord(s, row);
  owner(s, r, opts);
  const chainId = exact(s, 'chain_id', column(s, r, 'chain_id'), CHAIN_ID);
  const onchainTimestamp = optBigintText(s, 'onchain_timestamp', column(s, r, 'onchain_timestamp'));
  return {
    id: uuid(s, 'id', column(s, r, 'id')),
    checkedAt: timestampToMs(s, 'checked_at', column(s, r, 'checked_at')),
    chainId: chainId,
    contract: hex(s, 'contract_address', column(s, r, 'contract_address'), 20),
    submitter: hex(s, 'submitter_address', column(s, r, 'submitter_address'), 20),
    blockNumber: bigintText(s, 'block_number', column(s, r, 'block_number')),
    result: oneOf(s, 'result', column(s, r, 'result'), CHECK_RESULTS),
    ...(onchainTimestamp === undefined ? {} : { onchainTimestamp }),
    restored: bool(s, 'restored', column(s, r, 'restored')),
  };
}

/** The event with the transactions and checks that belong to it, in the order given. */
export function eventFromRows(
  eventRow: unknown,
  txRows: readonly unknown[],
  checkRows: readonly unknown[],
  opts: ReadOptions = {},
): ProvenanceEvent {
  const s = readSink('provenance_events');
  const r = rowRecord(s, eventRow);
  const userId = owner(s, r, opts);
  const id = uuid(s, 'id', column(s, r, 'id'));
  const rawEntityKey = column(s, r, 'entity_key');
  const entityKey =
    rawEntityKey === null || rawEntityKey === undefined
      ? undefined
      : str(s, 'entity_key', rawEntityKey, 1, 200);
  exact(s, 'schema_version', column(s, r, 'schema_version'), 1);
  const belongs = (table: RowTable, row: unknown): void => {
    const sink = readSink(table);
    const rec = rowRecord(sink, row);
    if (uuid(sink, 'event_id', column(sink, rec, 'event_id')) !== id) {
      sink.fail('event_id', 'mismatch');
    }
  };
  txRows.forEach((t) => {
    belongs('anchor_transactions', t);
  });
  checkRows.forEach((c) => {
    belongs('verification_checks', c);
  });
  const sub: ReadOptions = { userId };
  return {
    id,
    type: oneOf(s, 'event_type', column(s, r, 'event_type'), EVENT_TYPES),
    worldId: optUuid(s, 'world_id', column(s, r, 'world_id')),
    ...(entityKey === undefined ? {} : { entityKey }),
    schemaVersion: 1,
    canonicalJson: canonicalJsonValue(s, column(s, r, 'canonical_json')),
    salt: hex(s, 'salt', column(s, r, 'salt'), 32),
    eventHash: hex(s, 'event_hash', column(s, r, 'event_hash'), 32),
    createdAt: timestampToMs(s, 'created_at', column(s, r, 'created_at')),
    transactions: txRows.map((t) => anchorTxFromRow(t, sub)),
    verifications: checkRows.map((c) => verificationFromRow(c, sub)),
  };
}
