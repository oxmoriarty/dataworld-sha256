/**
 * Backup validation and parsing (R-18.3 AC3, R-19.3, design 11.2 step 1 and 2).
 *
 * Input is untrusted. `parseBackup` checks the size of the text, parses it prototype-safely
 * (`parseJsonSafely`: a `__proto__` key anywhere is refused, nesting is capped), then
 * `validateBackup` checks the structure, the references between records and the checksum. It
 * returns a NEW typed object: nothing of the parsed input is reused, attribute and position maps
 * are null-prototype objects, and strings stay data (HTML or bidirectional control characters are
 * kept as they are and never interpreted here).
 *
 * Issues name a field path and a fixed code, never the offending value. At most `MAX_ISSUES` are
 * listed. The checksum is checked only after the structure is valid, so a problem is named
 * precisely instead of as a checksum mismatch.
 *
 * Not done here (later steps of restore, design 11.2): recomputing the dataset hash and the event
 * hashes, which need Keccak-256.
 */
import { parseJsonSafely } from '../events/safeJson';
import { createAttributes } from '../model/serialize';
import type {
  AnchorTx,
  Entity,
  Hex,
  Relationship,
  ScenarioChange,
  VerificationCheck,
} from '../model/types';
import {
  KEY_MAX,
  validateAnchorTx,
  validateNewProvenanceEvent,
  validateNewScenario,
  validateNewWorld,
  validateStoredReport,
  validateStoredScenarioResult,
  validateVerificationCheck,
} from '../model/validate';
import { decodeReport, decodeScenarioResult } from '../records';
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { computeChecksum, isChecksum } from './checksum';
import {
  APP_VERSION_MAX,
  MAX_BACKUP_ROWS,
  MAX_EVENT_FACTS,
  MAX_ISSUES,
  MAX_IMPORT_BYTES,
} from './limits';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  type BackupBody,
  type BackupEvent,
  type BackupFile,
  type BackupPositions,
  type BackupReport,
  type BackupScenario,
  type BackupScenarioResult,
  type BackupWorld,
  type Sha256,
} from './types';

type Obj = Record<string, unknown>;

/** Placeholder world id for the model validators; the file holds no world id. */
const FILE_WORLD = 'backup';

const TOP_FIELDS = [
  'format',
  'version',
  'exportedAt',
  'appVersion',
  'world',
  'entities',
  'relationships',
  'layout',
  'scenarios',
  'scenarioResults',
  'reports',
  'provenance',
  'checksum',
] as const;

class Collector {
  readonly list: ValidationIssue[] = [];
  private overflow = false;
  add(field: string, issue: string): void {
    if (this.list.length < MAX_ISSUES) this.list.push({ field, issue });
    else this.overflow = true;
  }
  addAll(prefix: string, issues: readonly ValidationIssue[]): void {
    for (const i of issues) this.add(prefix === '' ? i.field : `${prefix}.${i.field}`, i.issue);
  }
  get any(): boolean {
    return this.list.length > 0;
  }
  done(): ValidationIssue[] {
    return this.overflow
      ? [...this.list, { field: '(file)', issue: 'too_many_issues' }]
      : this.list;
  }
}

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const own = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const idx = (path: string, i: number): string => `${path}[${String(i)}]`;
const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function noUnknown(c: Collector, o: Obj, allowed: readonly string[], path: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) c.add(path === '' ? k : `${path}.${k}`, 'unknown_field');
  }
}

function list(c: Collector, v: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(v)) {
    c.add(path, 'must_be_list');
    return [];
  }
  if (v.length > MAX_BACKUP_ROWS) {
    c.add(path, 'too_many_rows');
    return [];
  }
  return v as unknown[];
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? (v as string[]) : [];
}

// -----------------------------------------------------------------------------------------------

/**
 * The world members and the rows of the two lists, checked by the model's own validator. Issues on
 * the lists keep their `entities[i]` / `relationships[i]` paths; the rest are prefixed `world.`.
 */
function readWorld(
  c: Collector,
  v: unknown,
  entityRows: readonly Obj[],
  relationshipRows: readonly Obj[],
): BackupWorld | undefined {
  const w: Obj = isObj(v) ? v : {};
  if (!isObj(v)) c.add('world', 'must_be_object');
  else {
    noUnknown(
      c,
      v,
      [
        'name',
        'description',
        'sourceLabel',
        'isSynthetic',
        'flowTypes',
        'datasetHash',
        'schemaVersion',
      ],
      'world',
    );
  }
  const probe = validateNewWorld({
    id: FILE_WORLD,
    name: w.name,
    ...(w.description === undefined ? {} : { description: w.description }),
    sourceLabel: w.sourceLabel,
    isSynthetic: w.isSynthetic,
    schemaVersion: w.schemaVersion,
    flowTypes: w.flowTypes,
    ...(w.datasetHash === undefined ? {} : { datasetHash: w.datasetHash }),
    entities: entityRows,
    relationships: relationshipRows,
  });
  if (!probe.ok && isObj(v)) {
    for (const i of probe.error.issues) {
      const onList = i.field.startsWith('entities') || i.field.startsWith('relationships');
      c.add(onList ? i.field : `world.${i.field}`, i.issue);
    }
  }
  if (
    !isObj(v) ||
    (!probe.ok &&
      probe.error.issues.some(
        (i) => !i.field.startsWith('entities') && !i.field.startsWith('relationships'),
      ))
  ) {
    return undefined;
  }
  return {
    name: w.name as string,
    ...(typeof w.description === 'string' ? { description: w.description } : {}),
    sourceLabel: w.sourceLabel as string,
    isSynthetic: w.isSynthetic as boolean,
    flowTypes: [...strings(w.flowTypes)],
    ...(typeof w.datasetHash === 'string' ? { datasetHash: w.datasetHash as Hex } : {}),
    schemaVersion: 1,
  };
}

const ITEM_FIELDS = {
  entity: ['key', 'type', 'typeLabel', 'name', 'description', 'attributes'],
  relationship: ['key', 'type', 'typeLabel', 'source', 'destination', 'attributes'],
} as const;

function readItems(c: Collector, v: unknown, path: string, kind: 'entity' | 'relationship'): Obj[] {
  const out: Obj[] = [];
  list(c, v, path).forEach((item, i) => {
    if (!isObj(item)) {
      c.add(idx(path, i), 'must_be_object');
      return;
    }
    noUnknown(c, item, ITEM_FIELDS[kind], idx(path, i));
    out.push(item);
  });
  return out;
}

function toEntity(o: Obj): Entity {
  return {
    key: o.key as string,
    type: o.type as string,
    typeLabel: o.typeLabel as string,
    name: o.name as string,
    ...(typeof o.description === 'string' ? { description: o.description } : {}),
    attributes: createAttributes(o.attributes as Record<string, string>),
  };
}

function toRelationship(o: Obj): Relationship {
  return {
    key: o.key as string,
    type: o.type as string,
    typeLabel: o.typeLabel as string,
    source: o.source as string,
    destination: o.destination as string,
    attributes: createAttributes(o.attributes as Record<string, string>),
  };
}

function readPositions(c: Collector, v: unknown, entityKeys: ReadonlySet<string>): BackupPositions {
  const out = Object.create(null) as Record<string, readonly [number, number]>;
  if (!isObj(v)) {
    c.add('layout', 'must_be_object');
    return out;
  }
  noUnknown(c, v, ['positions'], 'layout');
  const positions = own(v, 'positions');
  if (!isObj(positions)) {
    c.add('layout.positions', 'must_be_object');
    return out;
  }
  const keys = Object.keys(positions);
  if (keys.length > MAX_BACKUP_ROWS) {
    c.add('layout.positions', 'too_many_rows');
    return out;
  }
  keys.forEach((key, i) => {
    const at = `layout.positions[${String(i)}]`;
    const p = positions[key];
    if (key.length < 1 || key.length > KEY_MAX) c.add(at, 'invalid_key');
    else if (!entityKeys.has(key)) c.add(at, 'unknown_entity');
    if (
      !Array.isArray(p) ||
      p.length !== 2 ||
      !p.every((n) => typeof n === 'number' && Number.isSafeInteger(n))
    ) {
      c.add(at, 'must_be_integer_pair');
      return;
    }
    Object.defineProperty(out, key, {
      value: [(p[0] as number) + 0, (p[1] as number) + 0] as const,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  });
  return out;
}

function ids(c: Collector, rows: readonly unknown[], path: string): Set<string> {
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const id = isObj(r) ? own(r, 'id') : undefined;
    if (typeof id !== 'string') return;
    if (seen.has(id)) c.add(`${idx(path, i)}.id`, 'duplicate');
    seen.add(id);
  });
  return seen;
}

function readScenarios(
  c: Collector,
  v: unknown,
  entityKeys: ReadonlySet<string>,
): BackupScenario[] {
  const rows = list(c, v, 'scenarios');
  ids(c, rows, 'scenarios');
  const out: BackupScenario[] = [];
  rows.forEach((row, i) => {
    const at = idx('scenarios', i);
    if (!isObj(row)) {
      c.add(at, 'must_be_object');
      return;
    }
    noUnknown(c, row, ['id', 'name', 'changes', 'flowTypes'], at);
    const r = validateNewScenario({
      id: row.id,
      worldId: FILE_WORLD,
      name: row.name,
      changes: row.changes,
      flowTypes: row.flowTypes,
    });
    if (!r.ok) {
      c.addAll(at, r.error.issues);
      return;
    }
    const changes: ScenarioChange[] = [];
    r.value.changes.forEach((ch, j) => {
      if (!entityKeys.has(ch.entityKey))
        c.add(`${at}.changes[${String(j)}].entityKey`, 'unknown_entity');
      changes.push({ kind: 'set_state', entityKey: ch.entityKey, state: 'offline' });
    });
    out.push({ id: r.value.id, name: r.value.name, changes, flowTypes: [...r.value.flowTypes] });
  });
  return out;
}

function readResults(
  c: Collector,
  v: unknown,
  scenarioIds: ReadonlySet<string>,
): BackupScenarioResult[] {
  const rows = list(c, v, 'scenarioResults');
  ids(c, rows, 'scenarioResults');
  const out: BackupScenarioResult[] = [];
  rows.forEach((row, i) => {
    const at = idx('scenarioResults', i);
    if (!isObj(row)) {
      c.add(at, 'must_be_object');
      return;
    }
    noUnknown(c, row, ['id', 'scenarioId', 'datasetHash', 'computedAt', 'result'], at);
    const r = validateStoredScenarioResult({
      ...pick(row, ['id', 'scenarioId', 'datasetHash', 'computedAt', 'result']),
      worldId: FILE_WORLD,
    });
    if (!r.ok) {
      c.addAll(at, r.error.issues);
      return;
    }
    if (!scenarioIds.has(r.value.scenarioId)) c.add(`${at}.scenarioId`, 'unknown_scenario');
    const decoded = decodeScenarioResult(r.value.result);
    if (!decoded.ok) {
      c.addAll(at, decoded.error.issues);
      return;
    }
    out.push({
      id: r.value.id,
      scenarioId: r.value.scenarioId,
      datasetHash: r.value.datasetHash,
      computedAt: r.value.computedAt,
      result: r.value.result,
    });
  });
  return out;
}

function readReports(c: Collector, v: unknown, resultIds: ReadonlySet<string>): BackupReport[] {
  const rows = list(c, v, 'reports');
  ids(c, rows, 'reports');
  const out: BackupReport[] = [];
  rows.forEach((row, i) => {
    const at = idx('reports', i);
    if (!isObj(row)) {
      c.add(at, 'must_be_object');
      return;
    }
    noUnknown(c, row, ['id', 'scenarioResultId', 'createdAt', 'report'], at);
    const r = validateStoredReport({
      ...pick(row, ['id', 'scenarioResultId', 'createdAt', 'report']),
      worldId: FILE_WORLD,
    });
    if (!r.ok) {
      c.addAll(at, r.error.issues);
      return;
    }
    if (!resultIds.has(r.value.scenarioResultId)) c.add(`${at}.scenarioResultId`, 'unknown_result');
    const decoded = decodeReport(r.value.report);
    if (!decoded.ok) {
      c.addAll(at, decoded.error.issues);
      return;
    }
    out.push({
      id: r.value.id,
      scenarioResultId: r.value.scenarioResultId,
      createdAt: r.value.createdAt,
      report: r.value.report,
    });
  });
  return out;
}

/** Only the named own members, so a hostile extra member never reaches a model validator. */
function pick(o: Obj, names: readonly string[]): Obj {
  const out: Obj = {};
  for (const n of names) if (Object.hasOwn(o, n)) out[n] = o[n];
  return out;
}

const EVENT_FIELDS = [
  'id',
  'eventType',
  'entityKey',
  'schemaVersion',
  'canonicalJson',
  'salt',
  'eventHash',
  'createdAt',
  'transactions',
  'verifications',
];

function readEvents(c: Collector, v: unknown, entityKeys: ReadonlySet<string>): BackupEvent[] {
  const rows = list(c, v, 'provenance');
  const out: BackupEvent[] = [];
  const hashes = new Set<string>();
  const factIds = new Set<string>();
  ids(c, rows, 'provenance');
  rows.forEach((row, i) => {
    const at = idx('provenance', i);
    if (!isObj(row)) {
      c.add(at, 'must_be_object');
      return;
    }
    noUnknown(c, row, EVENT_FIELDS, at);
    const r = validateNewProvenanceEvent({
      id: row.id,
      type: row.eventType,
      worldId: null,
      ...(row.entityKey === undefined ? {} : { entityKey: row.entityKey }),
      schemaVersion: row.schemaVersion,
      canonicalJson: row.canonicalJson,
      salt: row.salt,
      eventHash: row.eventHash,
    });
    if (!r.ok) {
      c.addAll(
        at,
        r.error.issues.map((x) => ({
          field: x.field === 'type' ? 'eventType' : x.field,
          issue: x.issue,
        })),
      );
    }
    if (!isInt(row.createdAt)) c.add(`${at}.createdAt`, 'invalid_number');
    if (typeof row.eventHash === 'string') {
      if (hashes.has(row.eventHash)) c.add(`${at}.eventHash`, 'duplicate');
      hashes.add(row.eventHash);
    }
    if (typeof row.canonicalJson === 'string') {
      if (new TextEncoder().encode(row.canonicalJson).length > 1048576) {
        c.add(`${at}.canonicalJson`, 'too_large');
      } else if (!parseJsonSafely(row.canonicalJson).ok) {
        c.add(`${at}.canonicalJson`, 'invalid_canonical_json');
      }
    }
    // A scenario report names no entity; an entity state change must name one that exists.
    if (typeof row.entityKey === 'string' && !entityKeys.has(row.entityKey)) {
      c.add(`${at}.entityKey`, 'unknown_entity');
    }
    const txs = facts(c, row.transactions, `${at}.transactions`, validateAnchorTx, factIds);
    const checks = facts(
      c,
      row.verifications,
      `${at}.verifications`,
      validateVerificationCheck,
      factIds,
    );
    if (!r.ok || !isInt(row.createdAt)) return;
    out.push({
      id: r.value.id,
      eventType: r.value.type,
      ...(r.value.entityKey === undefined ? {} : { entityKey: r.value.entityKey }),
      schemaVersion: 1,
      canonicalJson: r.value.canonicalJson,
      salt: r.value.salt,
      eventHash: r.value.eventHash,
      createdAt: row.createdAt,
      transactions: txs,
      verifications: checks,
    });
  });
  return out;
}

const TX_FIELDS = [
  'id',
  'txHash',
  'chainId',
  'contract',
  'submitter',
  'submittedAt',
  'receipt',
  'blockNumber',
  'restored',
];
const CHECK_FIELDS = [
  'id',
  'checkedAt',
  'chainId',
  'contract',
  'submitter',
  'blockNumber',
  'result',
  'onchainTimestamp',
  'restored',
];

function facts<T extends AnchorTx | VerificationCheck>(
  c: Collector,
  v: unknown,
  path: string,
  validate: (x: unknown) => Result<T, ValidationError>,
  seenIds: Set<string>,
): T[] {
  if (!Array.isArray(v)) {
    c.add(path, 'must_be_list');
    return [];
  }
  if (v.length > MAX_EVENT_FACTS) {
    c.add(path, 'too_many_rows');
    return [];
  }
  const allowed = path.endsWith('transactions') ? TX_FIELDS : CHECK_FIELDS;
  const out: T[] = [];
  (v as unknown[]).forEach((item, i) => {
    const at = idx(path, i);
    if (!isObj(item)) {
      c.add(at, 'must_be_object');
      return;
    }
    noUnknown(c, item, allowed, at);
    const r = validate(pick(item, allowed));
    if (!r.ok) {
      c.addAll(at, r.error.issues);
      return;
    }
    if (seenIds.has(r.value.id)) c.add(`${at}.id`, 'duplicate');
    seenIds.add(r.value.id);
    out.push(copyFact(r.value));
  });
  return out;
}

/** A fresh object holding only the known members that are present. */
function copyFact<T extends AnchorTx | VerificationCheck>(fact: T): T {
  return { ...fact };
}

// -----------------------------------------------------------------------------------------------

/**
 * Validates an already parsed value. Pure apart from the injected SHA-256. The result is a new
 * object; the input is not retained.
 */
export async function validateBackup(
  input: unknown,
  sha256: Sha256,
): Promise<Result<BackupFile, ValidationError>> {
  const c = new Collector();
  if (!isObj(input)) return err(validation([{ field: '(file)', issue: 'must_be_object' }]));

  if (Object.hasOwn(input, 'sourceFiles')) {
    return err(validation([{ field: 'sourceFiles', issue: 'not_supported_in_v1' }]));
  }
  if (own(input, 'format') !== BACKUP_FORMAT) {
    return err(validation([{ field: 'format', issue: 'unsupported_format' }]));
  }
  if (own(input, 'version') !== BACKUP_VERSION) {
    return err(validation([{ field: 'version', issue: 'unsupported_version' }]));
  }
  noUnknown(c, input, TOP_FIELDS, '');
  for (const k of TOP_FIELDS) if (!Object.hasOwn(input, k)) c.add(k, 'required');

  const exportedAt = own(input, 'exportedAt');
  if (!isInt(exportedAt)) c.add('exportedAt', 'invalid_number');
  const appVersion = own(input, 'appVersion');
  if (
    typeof appVersion !== 'string' ||
    appVersion.length < 1 ||
    appVersion.length > APP_VERSION_MAX
  ) {
    c.add('appVersion', 'invalid_label');
  }
  const checksum = own(input, 'checksum');
  if (!isChecksum(checksum)) c.add('checksum', 'invalid_format');

  const entityRows = readItems(c, own(input, 'entities'), 'entities', 'entity');
  const relationshipRows = readItems(
    c,
    own(input, 'relationships'),
    'relationships',
    'relationship',
  );
  const world = readWorld(c, own(input, 'world'), entityRows, relationshipRows);

  const entityKeys = new Set(
    entityRows.map((e) => e.key).filter((k): k is string => typeof k === 'string'),
  );
  const positions = readPositions(c, own(input, 'layout'), entityKeys);
  const scenarios = readScenarios(c, own(input, 'scenarios'), entityKeys);
  const results = readResults(
    c,
    own(input, 'scenarioResults'),
    new Set(scenarios.map((s) => s.id)),
  );
  const reports = readReports(c, own(input, 'reports'), new Set(results.map((r) => r.id)));
  const provenance = readEvents(c, own(input, 'provenance'), entityKeys);

  if (c.any || world === undefined || !isInt(exportedAt) || typeof appVersion !== 'string') {
    return err(validation(c.done()));
  }

  const body: BackupBody = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    appVersion,
    world,
    entities: entityRows.map(toEntity),
    relationships: relationshipRows.map(toRelationship),
    layout: { positions },
    scenarios,
    scenarioResults: results,
    reports,
    provenance,
  };
  let actual: string;
  try {
    actual = await computeChecksum(body, sha256);
  } catch {
    // Not writable as canonical JSON (for example keys that collide after NFC normalization).
    return err(validation([{ field: 'checksum', issue: 'not_computable' }]));
  }
  if (actual !== checksum) return err(validation([{ field: 'checksum', issue: 'mismatch' }]));
  return ok({ ...body, checksum: actual });
}

// -----------------------------------------------------------------------------------------------

export type BackupParseFailure = 'too_large' | 'invalid_json' | 'forbidden_key' | 'too_deep';

/**
 * Parses and validates the text of a backup file. The text is the JSON itself: a gzip file is
 * decompressed first by the caller (`adapters/backup`), with the same size limit.
 */
export async function parseBackup(
  text: string,
  sha256: Sha256,
): Promise<Result<BackupFile, ValidationError>> {
  // Every UTF-16 unit takes at most 3 bytes, so a short text is certainly within the limit and a
  // longer one is measured exactly.
  if (
    text.length * 3 > MAX_IMPORT_BYTES &&
    new TextEncoder().encode(text).length > MAX_IMPORT_BYTES
  ) {
    return err(validation([{ field: '(file)', issue: 'too_large' }]));
  }
  const parsed = parseJsonSafely(text);
  if (!parsed.ok) return err(validation([{ field: '(file)', issue: parsed.reason }]));
  return validateBackup(parsed.value, sha256);
}
