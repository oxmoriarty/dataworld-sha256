/**
 * Dataset hash (R-8.5, design 4.1 and 10.5): keccak256 of the canonical World, format version 1.
 *
 * Fixed v1 contract. The hashed document is exactly:
 *
 *   { "domain": "dataworld.dataset", "schemaVersion": 1,
 *     "entities":      [ {key,type,typeLabel,name,description?,attributes} ... ],
 *     "relationships": [ {key,type,typeLabel,source,destination,attributes} ... ] }
 *
 * (canonical JSON sorts the top-level keys: domain, entities, relationships, schemaVersion).
 * `domain` and `schemaVersion` are part of the hashed bytes, so a dataset hash can never equal
 * a hash of another document type or of a future format. v1 is immutable once hashes are
 * persisted; an incompatible change needs schemaVersion 2 (design 10.5).
 *
 * Excluded on purpose, each for a stated reason:
 * - id, createdAt, revision: differ per import and per restore (R-2.5 AC1, R-18.3 new ids).
 * - datasetHash: circular.
 * - name, description, sourceLabel, isSynthetic, flowTypes: world metadata the user may edit
 *   later (WorldMetadataPatch), and the stored hash is only compared on load, so editing a name
 *   must not look like data corruption. flowTypes is the owner's decision (excluded).
 * - schemaVersion of the World record: that is the storage schema, unrelated to the hash format
 *   version above.
 * Entity and relationship typeLabel ARE hashed (owner's decision). An entity's optional
 * `description` is omitted when absent (never null), as in serializeWorld.
 *
 * Entities and relationships are sorted by key (UTF-16 code units, after NFC). Attribute values
 * must be strings (checked here at runtime, since cloud and restored data are untrusted); keys
 * are sorted by the canonical JSON. Output is canonical JSON from P11.1, hashed through the
 * injected keccak.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import type { World } from '../model/types';
import { canonicalize, CanonicalJsonError } from './canonicalJson';
import type { Hex32 } from './envelope';
import { hashCanonicalJson, type Keccak256 } from './hash';

export const DATASET_HASH_DOMAIN = 'dataworld.dataset';
export const DATASET_HASH_SCHEMA_VERSION = 1;

export type DatasetHashInput = Pick<World, 'entities' | 'relationships'>;

type Obj = Record<string, unknown>;

function read(record: object, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(record, key);
  return d !== undefined && 'value' in d ? d.value : undefined;
}

function isObject(v: unknown): v is object {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function nfc(s: string): string {
  return s.normalize('NFC');
}

function stringsOf(
  record: object,
  fields: readonly string[],
  path: string,
  issues: ValidationIssue[],
): Obj {
  const out: Obj = {};
  for (const f of fields) {
    const v = read(record, f);
    if (typeof v === 'string') out[f] = v;
    else issues.push({ field: `${path}.${f}`, issue: 'not_a_string' });
  }
  return out;
}

function attributesOf(record: object, path: string, issues: ValidationIssue[]): Obj | null {
  const raw = read(record, 'attributes');
  if (!isObject(raw)) {
    issues.push({ field: `${path}.attributes`, issue: 'not_an_object' });
    return null;
  }
  const out = Object.create(null) as Obj;
  for (const k of Object.keys(raw)) {
    const v = read(raw, k);
    if (typeof v !== 'string') {
      issues.push({ field: `${path}.attributes`, issue: 'not_a_string' });
      continue;
    }
    Object.defineProperty(out, k, {
      value: v,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out;
}

function collect(
  list: unknown,
  name: 'entities' | 'relationships',
  fields: readonly string[],
  issues: ValidationIssue[],
): Obj[] {
  if (!Array.isArray(list)) {
    issues.push({ field: name, issue: 'not_an_array' });
    return [];
  }
  const out: Obj[] = [];
  list.forEach((item: unknown, i) => {
    const path = `${name}[${String(i)}]`;
    if (!isObject(item)) {
      issues.push({ field: path, issue: 'not_an_object' });
      return;
    }
    const row = stringsOf(item, fields, path, issues);
    if (name === 'entities') {
      const d = read(item, 'description');
      if (d !== undefined) {
        if (typeof d === 'string') row.description = d;
        else issues.push({ field: `${path}.description`, issue: 'not_a_string' });
      }
    }
    const attrs = attributesOf(item, path, issues);
    if (attrs) row.attributes = attrs;
    out.push(row);
  });
  return out;
}

/** The canonical JSON text that is hashed (exposed so tests and tools can show the input). */
export function canonicalDatasetJson(world: DatasetHashInput): Result<string, ValidationError> {
  const issues: ValidationIssue[] = [];
  const entities = collect(
    read(world, 'entities'),
    'entities',
    ['key', 'type', 'typeLabel', 'name'],
    issues,
  );
  const relationships = collect(
    read(world, 'relationships'),
    'relationships',
    ['key', 'type', 'typeLabel', 'source', 'destination'],
    issues,
  );
  if (issues.length > 0) return err(validation(issues));

  const sortByKey = (rows: Obj[], name: string): void => {
    rows.sort((a, b) => byCodeUnit(nfc(String(a.key)), nfc(String(b.key))));
    for (let i = 1; i < rows.length; i++) {
      if (nfc(String(rows[i - 1]?.key)) === nfc(String(rows[i]?.key))) {
        issues.push({ field: name, issue: 'duplicate_key' });
        return;
      }
    }
  };
  sortByKey(entities, 'entities');
  sortByKey(relationships, 'relationships');
  if (issues.length > 0) return err(validation(issues));

  try {
    return ok(
      canonicalize({
        domain: DATASET_HASH_DOMAIN,
        schemaVersion: DATASET_HASH_SCHEMA_VERSION,
        entities,
        relationships,
      }),
    );
  } catch (e) {
    if (!(e instanceof CanonicalJsonError)) throw e;
    return err(validation([{ field: 'world', issue: e.code }]));
  }
}

/** keccak256(utf8(canonicalDatasetJson)) as lower-case 0x + 64 hex. No wallet, no network. */
export function computeDatasetHash(
  world: DatasetHashInput,
  keccak256: Keccak256,
): Result<Hex32, ValidationError> {
  const json = canonicalDatasetJson(world);
  if (!json.ok) return json;
  return hashCanonicalJson(json.value, keccak256);
}

/**
 * Recomputes the v1 hash and compares it with `expected`. `schemaVersion`, when stated, must be
 * 1: any other value is a typed error, never silently treated as v1.
 */
export function verifyDatasetHash(
  world: DatasetHashInput,
  expected: string,
  keccak256: Keccak256,
  schemaVersion?: unknown,
): Result<boolean, ValidationError> {
  if (schemaVersion !== undefined && schemaVersion !== DATASET_HASH_SCHEMA_VERSION) {
    return err(validation([{ field: 'schemaVersion', issue: 'unsupported_version' }]));
  }
  const actual = computeDatasetHash(world, keccak256);
  if (!actual.ok) return actual;
  return ok(actual.value === expected);
}
