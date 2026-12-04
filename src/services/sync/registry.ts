/**
 * The closed operation registry (design 5.2): for every kind, how to recognise a well-formed
 * payload, which subject it acts on and which subjects it needs first. The runner orders the queue
 * with these (design 5.2 "Ordering"): operations on one subject run in `seq` order, an operation
 * waits for earlier operations on the subjects it requires, and operations on unrelated subjects
 * do not wait for each other. A failed or blocked operation therefore holds back only the
 * operations that depend on it.
 *
 * Subjects: `world:<id>` (create, uploads, completion, metadata, deletion), `layout:<worldId>`,
 * `scenario:<id>`, `result:<id>`, `report:<id>`, `event:<id>`, `tx:<id>`, `verification:<id>`,
 * `file:<id>` and `backup:<id>`.
 */
import {
  OPERATION_KINDS,
  isOperationKind,
  type OperationKind,
  type OperationPayloads,
  type OutboxOperation,
} from './operations';

interface Spec<K extends OperationKind> {
  /** True when `payload` has the shape this kind needs. A record that fails is quarantined. */
  readonly check: (payload: unknown) => payload is OperationPayloads[K];
  readonly subject: (payload: OperationPayloads[K], worldId: string | null) => string;
  readonly requires: (payload: OperationPayloads[K], worldId: string | null) => readonly string[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const has = (v: unknown, ...keys: string[]): v is Record<string, unknown> =>
  isObject(v) && keys.every((k) => Object.hasOwn(v, k));
const world = (id: string | null): readonly string[] => (id === null ? [] : [`world:${id}`]);

const chunkCheck = (p: unknown): p is OperationPayloads['world.upload_entities'] =>
  has(p, 'worldId', 'index', 'size', 'count') &&
  str(p.worldId) &&
  int(p.index) &&
  int(p.size) &&
  p.size > 0 &&
  int(p.count);

const worldOnly = (p: unknown): p is { readonly worldId: string } =>
  has(p, 'worldId') && str(p.worldId);

const idOnly = (p: unknown): p is { readonly id: string } => has(p, 'id') && str(p.id);

type Specs = { readonly [K in OperationKind]: Spec<K> };

const SPECS: Specs = {
  'world.create': {
    check: (p): p is OperationPayloads['world.create'] =>
      has(p, 'world') &&
      has(p.world, 'id', 'name', 'datasetHash', 'entityCount', 'relationshipCount') &&
      str(p.world.id),
    subject: (p) => `world:${p.world.id}`,
    requires: () => [],
  },
  'world.upload_entities': {
    check: chunkCheck,
    subject: (p) => `world:${p.worldId}`,
    requires: () => [],
  },
  'world.upload_relationships': {
    check: chunkCheck,
    subject: (p) => `world:${p.worldId}`,
    requires: () => [],
  },
  'world.complete': {
    check: (p): p is OperationPayloads['world.complete'] =>
      has(p, 'worldId', 'datasetHash', 'entityCount', 'relationshipCount') &&
      str(p.worldId) &&
      str(p.datasetHash) &&
      int(p.entityCount) &&
      int(p.relationshipCount),
    subject: (p) => `world:${p.worldId}`,
    requires: () => [],
  },
  'world.update_meta': {
    check: (p): p is OperationPayloads['world.update_meta'] =>
      has(p, 'worldId', 'patch') && str(p.worldId) && isObject(p.patch),
    subject: (p) => `world:${p.worldId}`,
    requires: () => [],
  },
  'world.delete': {
    check: (p): p is OperationPayloads['world.delete'] => worldOnly(p),
    subject: (p) => `world:${p.worldId}`,
    requires: () => [],
  },
  'layout.apply': {
    check: (p): p is OperationPayloads['layout.apply'] =>
      has(p, 'worldId', 'localMoves') && str(p.worldId) && isObject(p.localMoves),
    subject: (p) => `layout:${p.worldId}`,
    requires: (p) => world(p.worldId),
  },
  'layout.reset': {
    check: (p): p is OperationPayloads['layout.reset'] => worldOnly(p),
    subject: (p) => `layout:${p.worldId}`,
    requires: (p) => world(p.worldId),
  },
  'layout.restore_previous': {
    check: (p): p is OperationPayloads['layout.restore_previous'] =>
      has(p, 'worldId', 'positions') && str(p.worldId) && isObject(p.positions),
    subject: (p) => `layout:${p.worldId}`,
    requires: (p) => world(p.worldId),
  },
  'scenario.upsert': {
    check: (p): p is OperationPayloads['scenario.upsert'] =>
      has(p, 'mode') &&
      ((p.mode === 'create' && has(p.scenario, 'id', 'worldId') && str(p.scenario.id)) ||
        (p.mode === 'update' && has(p, 'id', 'patch') && str(p.id) && isObject(p.patch))),
    subject: (p) => `scenario:${p.mode === 'create' ? p.scenario.id : p.id}`,
    requires: (_p, w) => world(w),
  },
  'scenario.delete': {
    check: (p): p is OperationPayloads['scenario.delete'] => idOnly(p),
    subject: (p) => `scenario:${p.id}`,
    requires: (_p, w) => world(w),
  },
  'result.insert': {
    check: (p): p is OperationPayloads['result.insert'] =>
      has(p, 'record') && has(p.record, 'id', 'scenarioId') && str(p.record.id),
    subject: (p) => `result:${p.record.id}`,
    requires: (p, w) => [`scenario:${p.record.scenarioId}`, ...world(w)],
  },
  'report.insert': {
    check: (p): p is OperationPayloads['report.insert'] =>
      has(p, 'record') && has(p.record, 'id', 'scenarioResultId') && str(p.record.id),
    subject: (p) => `report:${p.record.id}`,
    requires: (p, w) => [`result:${p.record.scenarioResultId}`, ...world(w)],
  },
  'report.delete': {
    check: (p): p is OperationPayloads['report.delete'] => idOnly(p),
    subject: (p) => `report:${p.id}`,
    requires: () => [],
  },
  'event.insert': {
    check: (p): p is OperationPayloads['event.insert'] =>
      has(p, 'event') && has(p.event, 'id') && str(p.event.id),
    subject: (p) => `event:${p.event.id}`,
    requires: (_p, w) => world(w),
  },
  'event.delete': {
    check: (p): p is OperationPayloads['event.delete'] => idOnly(p),
    subject: (p) => `event:${p.id}`,
    requires: () => [],
  },
  'tx.insert': {
    check: (p): p is OperationPayloads['tx.insert'] =>
      has(p, 'eventId', 'transaction') && str(p.eventId) && has(p.transaction, 'id'),
    subject: (p) => `tx:${String((p.transaction as { id: unknown }).id)}`,
    requires: (p) => [`event:${p.eventId}`],
  },
  'tx.update_receipt': {
    check: (p): p is OperationPayloads['tx.update_receipt'] =>
      has(p, 'transactionId', 'update') && str(p.transactionId) && isObject(p.update),
    subject: (p) => `tx:${p.transactionId}`,
    requires: () => [],
  },
  'verification.insert': {
    check: (p): p is OperationPayloads['verification.insert'] =>
      has(p, 'eventId', 'check') && str(p.eventId) && has(p.check, 'id'),
    subject: (p) => `verification:${String((p.check as { id: unknown }).id)}`,
    requires: (p) => [`event:${p.eventId}`],
  },
  'file.reserve': {
    check: (p): p is OperationPayloads['file.reserve'] =>
      has(p, 'id', 'worldId', 'role', 'name', 'sizeBytes', 'sha256') && str(p.id) && str(p.worldId),
    subject: (p) => `file:${p.id}`,
    requires: (p) => world(p.worldId),
  },
  'file.mark_uploaded': {
    check: (p): p is OperationPayloads['file.mark_uploaded'] => idOnly(p),
    subject: (p) => `file:${p.id}`,
    requires: () => [],
  },
  'file.delete': {
    check: (p): p is OperationPayloads['file.delete'] => idOnly(p),
    subject: (p) => `file:${p.id}`,
    requires: () => [],
  },
  'backup.reserve': {
    check: (p): p is OperationPayloads['backup.reserve'] =>
      has(p, 'id', 'worldId', 'name', 'sizeBytes', 'sha256', 'gzip') && str(p.id),
    subject: (p) => `backup:${p.id}`,
    requires: (p) => world(p.worldId),
  },
  'backup.mark_uploaded': {
    check: (p): p is OperationPayloads['backup.mark_uploaded'] => idOnly(p),
    subject: (p) => `backup:${p.id}`,
    requires: () => [],
  },
  'backup.delete': {
    check: (p): p is OperationPayloads['backup.delete'] => idOnly(p),
    subject: (p) => `backup:${p.id}`,
    requires: () => [],
  },
};

/** The kinds the registry knows, in the order of the design table. */
export function registeredKinds(): readonly OperationKind[] {
  return Object.keys(SPECS).filter(isOperationKind);
}

/** Whether the registry has exactly the kinds of the closed list and no others. */
export function registryIsClosed(): boolean {
  const known = new Set(registeredKinds());
  return known.size === OPERATION_KINDS.length && OPERATION_KINDS.every((k) => known.has(k));
}

/** Why an operation cannot be understood, or null. A bad record is quarantined, never run. */
export function malformed(op: Pick<OutboxOperation, 'kind' | 'payload'>): string | null {
  if (!isOperationKind(op.kind)) return 'unknown_kind';
  const spec = SPECS[op.kind] as Spec<OperationKind>;
  return spec.check(op.payload) ? null : 'bad_payload';
}

export interface Dependencies {
  readonly subject: string;
  readonly requires: readonly string[];
}

/** Subject and required subjects of a well-formed operation. */
export function dependenciesOf(op: OutboxOperation): Dependencies {
  const spec = SPECS[op.kind] as Spec<OperationKind>;
  return {
    subject: spec.subject(op.payload as never, op.worldId),
    requires: spec.requires(op.payload as never, op.worldId),
  };
}

/** Kinds that bring a subject into existence in the cloud. Later operations that need it wait for these only. */
function creates(op: OutboxOperation): boolean {
  switch (op.kind) {
    case 'world.create':
    case 'world.upload_entities':
    case 'world.upload_relationships':
    case 'world.complete':
    case 'result.insert':
    case 'report.insert':
    case 'event.insert':
    case 'file.reserve':
    case 'backup.reserve':
      return true;
    case 'scenario.upsert':
      return (op.payload as { mode?: unknown }).mode === 'create';
    default:
      return false;
  }
}

/**
 * Whether `op` has to wait for the earlier operation `other`: they act on the same subject, or
 * `op` needs a subject that `other` brings into existence (a layout needs its world to exist, not
 * to be renamed), or `op` deletes the world `other` belongs to. Both must be well formed.
 */
export function dependsOn(op: OutboxOperation, other: OutboxOperation): boolean {
  const mine = dependenciesOf(op);
  const theirs = dependenciesOf(other);
  if (theirs.subject === mine.subject) return true;
  if (mine.requires.includes(theirs.subject) && creates(other)) return true;
  return op.kind === 'world.delete' && other.worldId !== null && other.worldId === op.worldId;
}

/**
 * The first earlier operation that `op` has to wait for, or null. A world deletion waits for every
 * earlier operation of its world, because it removes what they act on. A quarantined operation
 * never holds anything back (R-17.5 AC6).
 */
export function blockerOf(
  op: OutboxOperation,
  earlier: readonly OutboxOperation[],
): OutboxOperation | null {
  if (malformed(op) !== null) return null;
  for (const other of earlier) {
    if (other.seq >= op.seq || other.state === 'quarantined' || malformed(other) !== null) continue;
    if (dependsOn(op, other)) return other;
  }
  return null;
}
