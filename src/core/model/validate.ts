/**
 * Pure validators. Each takes untrusted input and returns the typed value or a
 * ValidationError. Issues name the field and a fixed issue string, never the offending value.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { isJsonValue, jsonbTextBytes, RECORD_JSON_MAX_BYTES } from './jsonSize';
import type {
  AnchorTx,
  NewProvenanceEvent,
  NewScenario,
  NewWorld,
  ReceiptUpdate,
  ScenarioPatch,
  StoredPositions,
  StoredReport,
  StoredScenarioResult,
  VerificationCheck,
  WorldMetadataPatch,
} from './types';

export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 2000;
export const KEY_MAX = 200;
/** Most UTF-8 bytes of one serialized attribute map (compact JSON, keys in code-unit order). */
export const ATTRIBUTES_MAX_BYTES = 8192;
export const CHAIN_ID = 84532;

const HEX = /^0x[0-9a-f]+$/;
const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const DIGITS = /^[0-9]+$/;
const EVENT_TYPES = ['scenario_report', 'entity_state_change', 'dataset_snapshot'];
const RECEIPTS = ['pending', 'success', 'reverted', 'dropped'];
const TERMINAL_RECEIPTS = ['success', 'reverted', 'dropped'];
const CHECK_RESULTS = ['match', 'mismatch', 'not_found'];

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

class Issues {
  readonly list: ValidationIssue[] = [];
  add(field: string, issue: string): void {
    this.list.push({ field, issue });
  }
  result<T>(value: unknown): Result<T, ValidationError> {
    return this.list.length > 0 ? err(validation(this.list)) : ok(value as T);
  }
}

function text(
  i: Issues,
  o: Obj,
  field: string,
  min: number,
  max: number,
  path = field,
): string | undefined {
  const v = o[field];
  if (typeof v !== 'string') {
    i.add(path, 'must_be_string');
    return undefined;
  }
  if (v.length < min) i.add(path, min === 1 ? 'required' : 'too_short');
  else if (v.length > max) i.add(path, 'too_long');
  return v;
}

function optionalText(i: Issues, o: Obj, field: string, max: number, path = field): void {
  if (o[field] !== undefined) text(i, o, field, 0, max, path);
}

function stringList(i: Issues, v: unknown, path: string): void {
  if (!Array.isArray(v)) {
    i.add(path, 'must_be_list');
    return;
  }
  if (v.some((x) => typeof x !== 'string')) i.add(path, 'must_be_strings');
}

function pattern(
  i: Issues,
  o: Obj,
  field: string,
  re: RegExp,
  issue: string,
  optional = false,
): void {
  const v = o[field];
  if (v === undefined && optional) return;
  if (typeof v !== 'string' || !re.test(v)) i.add(field, issue);
}

function oneOf(i: Issues, o: Obj, field: string, allowed: readonly unknown[]): void {
  if (!allowed.includes(o[field])) i.add(field, 'invalid_value');
}

function attributes(i: Issues, v: unknown, path: string): void {
  if (!isObj(v)) {
    i.add(path, 'must_be_object');
    return;
  }
  if (Object.values(v).some((x) => typeof x !== 'string')) {
    i.add(path, 'values_must_be_strings');
    return;
  }
  if (attributesBytes(v as Record<string, string>) > ATTRIBUTES_MAX_BYTES) i.add(path, 'too_large');
}

/** UTF-8 bytes of the compact JSON form, the same measure the importer uses (R-2.5 AC3). */
export function attributesBytes(attributes: Readonly<Record<string, string>>): number {
  const body = Object.keys(attributes)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${JSON.stringify(attributes[k])}`)
    .join(',');
  return new TextEncoder().encode(`{${body}}`).length;
}

function uniqueKeys(i: Issues, list: readonly unknown[], path: string): Set<string> {
  const seen = new Set<string>();
  list.forEach((item, idx) => {
    const at = `${path}[${String(idx)}]`;
    if (!isObj(item)) {
      i.add(at, 'must_be_object');
      return;
    }
    const key = text(i, item, 'key', 1, KEY_MAX, `${at}.key`);
    if (key === undefined) return;
    if (seen.has(key)) i.add(`${at}.key`, 'duplicate');
    seen.add(key);
  });
  return seen;
}

export function validateNewWorld(input: unknown): Result<NewWorld, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('world', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  text(i, input, 'name', 1, NAME_MAX);
  optionalText(i, input, 'description', DESCRIPTION_MAX);
  text(i, input, 'sourceLabel', 1, KEY_MAX);
  if (typeof input.isSynthetic !== 'boolean') i.add('isSynthetic', 'must_be_boolean');
  if (input.schemaVersion !== 1) i.add('schemaVersion', 'unsupported');
  stringList(i, input.flowTypes, 'flowTypes');
  pattern(i, input, 'datasetHash', HASH, 'invalid_hash', true);

  let entityKeys = new Set<string>();
  if (Array.isArray(input.entities)) {
    const entities = input.entities as unknown[];
    entityKeys = uniqueKeys(i, entities, 'entities');
    entities.forEach((e, idx) => {
      if (!isObj(e)) return;
      const at = `entities[${String(idx)}]`;
      text(i, e, 'type', 1, KEY_MAX, `${at}.type`);
      text(i, e, 'typeLabel', 1, KEY_MAX, `${at}.typeLabel`);
      text(i, e, 'name', 1, KEY_MAX, `${at}.name`);
      optionalText(i, e, 'description', DESCRIPTION_MAX, `${at}.description`);
      attributes(i, e.attributes, `${at}.attributes`);
    });
  } else i.add('entities', 'must_be_list');

  if (Array.isArray(input.relationships)) {
    const rels = input.relationships as unknown[];
    uniqueKeys(i, rels, 'relationships');
    rels.forEach((r, idx) => {
      if (!isObj(r)) return;
      const at = `relationships[${String(idx)}]`;
      text(i, r, 'type', 1, KEY_MAX, `${at}.type`);
      text(i, r, 'typeLabel', 1, KEY_MAX, `${at}.typeLabel`);
      for (const end of ['source', 'destination']) {
        const k = text(i, r, end, 1, KEY_MAX, `${at}.${end}`);
        if (k !== undefined && !entityKeys.has(k)) i.add(`${at}.${end}`, 'unknown_entity');
      }
      attributes(i, r.attributes, `${at}.attributes`);
    });
  } else i.add('relationships', 'must_be_list');

  return i.result(input);
}

export function validateWorldMetadataPatch(
  input: unknown,
): Result<WorldMetadataPatch, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('patch', 'must_be_object');
    return i.result(input);
  }
  if (
    input.name === undefined &&
    input.description === undefined &&
    input.flowTypes === undefined
  ) {
    i.add('patch', 'empty');
  }
  if (input.name !== undefined) text(i, input, 'name', 1, NAME_MAX);
  if (input.description !== undefined && input.description !== null) {
    text(i, input, 'description', 0, DESCRIPTION_MAX);
  }
  if (input.flowTypes !== undefined) stringList(i, input.flowTypes, 'flowTypes');
  return i.result(input);
}

function changes(i: Issues, v: unknown, path: string): void {
  if (!Array.isArray(v)) {
    i.add(path, 'must_be_list');
    return;
  }
  (v as unknown[]).forEach((c, idx) => {
    const at = `${path}[${String(idx)}]`;
    if (!isObj(c)) {
      i.add(at, 'must_be_object');
      return;
    }
    if (c.kind !== 'set_state') i.add(`${at}.kind`, 'invalid_value');
    if (c.state !== 'offline') i.add(`${at}.state`, 'invalid_value');
    text(i, c, 'entityKey', 1, KEY_MAX, `${at}.entityKey`);
  });
}

export function validateNewScenario(input: unknown): Result<NewScenario, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('scenario', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  text(i, input, 'worldId', 1, KEY_MAX);
  text(i, input, 'name', 1, NAME_MAX);
  changes(i, input.changes, 'changes');
  stringList(i, input.flowTypes, 'flowTypes');
  return i.result(input);
}

export function validateScenarioPatch(input: unknown): Result<ScenarioPatch, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('patch', 'must_be_object');
    return i.result(input);
  }
  if (input.name === undefined && input.changes === undefined && input.flowTypes === undefined) {
    i.add('patch', 'empty');
  }
  if (input.name !== undefined) text(i, input, 'name', 1, NAME_MAX);
  if (input.changes !== undefined) changes(i, input.changes, 'changes');
  if (input.flowTypes !== undefined) stringList(i, input.flowTypes, 'flowTypes');
  return i.result(input);
}

export function validateNewProvenanceEvent(
  input: unknown,
): Result<NewProvenanceEvent, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('event', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  oneOf(i, input, 'type', EVENT_TYPES);
  if (input.worldId !== null && (typeof input.worldId !== 'string' || input.worldId === '')) {
    i.add('worldId', 'must_be_id_or_null');
  }
  if (input.entityKey !== undefined) text(i, input, 'entityKey', 1, KEY_MAX);
  if (input.schemaVersion !== 1) i.add('schemaVersion', 'unsupported');
  text(i, input, 'canonicalJson', 1, Number.MAX_SAFE_INTEGER);
  pattern(i, input, 'salt', HEX, 'invalid_hex');
  pattern(i, input, 'eventHash', HASH, 'invalid_hash');
  return i.result(input);
}

function isCount(v: unknown): boolean {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

export function validateAnchorTx(input: unknown): Result<AnchorTx, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('transaction', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  pattern(i, input, 'txHash', HASH, 'invalid_hash');
  if (input.chainId !== CHAIN_ID) i.add('chainId', 'unsupported');
  pattern(i, input, 'contract', ADDRESS, 'invalid_address');
  pattern(i, input, 'submitter', ADDRESS, 'invalid_address');
  if (!isCount(input.submittedAt)) i.add('submittedAt', 'invalid_number');
  oneOf(i, input, 'receipt', RECEIPTS);
  pattern(i, input, 'blockNumber', DIGITS, 'invalid_number', true);
  if (input.restored !== undefined && typeof input.restored !== 'boolean') {
    i.add('restored', 'must_be_boolean');
  }
  // A restored transaction starts pending until it is independently verified. The receipt can
  // then only move through updateTransactionReceipt (owner rule; the import cannot claim success).
  if (
    input.restored === true &&
    typeof input.receipt === 'string' &&
    TERMINAL_RECEIPTS.includes(input.receipt)
  ) {
    i.add('receipt', 'restored_must_be_pending');
  }
  return i.result(input);
}

export function validateVerificationCheck(
  input: unknown,
): Result<VerificationCheck, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('verification', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  if (!isCount(input.checkedAt)) i.add('checkedAt', 'invalid_number');
  if (input.chainId !== CHAIN_ID) i.add('chainId', 'unsupported');
  pattern(i, input, 'contract', ADDRESS, 'invalid_address');
  pattern(i, input, 'submitter', ADDRESS, 'invalid_address');
  pattern(i, input, 'blockNumber', DIGITS, 'invalid_number');
  oneOf(i, input, 'result', CHECK_RESULTS);
  pattern(i, input, 'onchainTimestamp', DIGITS, 'invalid_number', true);
  if (input.restored !== undefined && typeof input.restored !== 'boolean') {
    i.add('restored', 'must_be_boolean');
  }
  return i.result(input);
}

export function validateReceiptUpdate(input: unknown): Result<ReceiptUpdate, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('update', 'must_be_object');
    return i.result(input);
  }
  oneOf(i, input, 'receipt', TERMINAL_RECEIPTS);
  pattern(i, input, 'blockNumber', DIGITS, 'invalid_number', true);
  return i.result(input);
}

/** Node moves: an object of entity key to a pair of finite numbers. May be empty. */
export function validateLayoutMoves(input: unknown): Result<StoredPositions, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('moves', 'must_be_object');
    return i.result(input);
  }
  for (const key of Object.keys(input)) {
    const at = `moves[${String(Object.keys(input).indexOf(key))}]`;
    if (key.length < 1 || key.length > KEY_MAX) i.add(at, 'invalid_key');
    const pos = input[key];
    if (
      !Array.isArray(pos) ||
      pos.length !== 2 ||
      !pos.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      i.add(at, 'must_be_finite_pair');
    }
  }
  return i.result(input);
}

/** A stored result or report body: a JSON object with `format: 1`, at most 1 MiB (design 16.7). */
function recordBody(i: Issues, o: Obj, field: 'result' | 'report'): void {
  const body = o[field];
  if (!isObj(body)) {
    i.add(field, 'must_be_object');
    return;
  }
  if (!isJsonValue(body)) {
    i.add(field, 'not_json');
    return;
  }
  if (body.format !== 1) i.add(`${field}.format`, 'unsupported');
  if (jsonbTextBytes(body) > RECORD_JSON_MAX_BYTES) i.add(field, 'too_large');
}

export function validateStoredScenarioResult(
  input: unknown,
): Result<StoredScenarioResult, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('scenarioResult', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  text(i, input, 'worldId', 1, KEY_MAX);
  text(i, input, 'scenarioId', 1, KEY_MAX);
  pattern(i, input, 'datasetHash', HASH, 'invalid_hash');
  if (!isCount(input.computedAt)) i.add('computedAt', 'invalid_number');
  recordBody(i, input, 'result');
  return i.result(input);
}

export function validateStoredReport(input: unknown): Result<StoredReport, ValidationError> {
  const i = new Issues();
  if (!isObj(input)) {
    i.add('report', 'must_be_object');
    return i.result(input);
  }
  text(i, input, 'id', 1, KEY_MAX);
  text(i, input, 'worldId', 1, KEY_MAX);
  text(i, input, 'scenarioResultId', 1, KEY_MAX);
  if (!isCount(input.createdAt)) i.add('createdAt', 'invalid_number');
  recordBody(i, input, 'report');
  return i.result(input);
}
