/**
 * Deterministic JSON serialization and strict parsing of a World (design 4.1).
 * Output is canonical: object keys, entities, relationships, attribute entries and flow types
 * are sorted by UTF-16 code-unit order, so equal worlds always serialize to identical text.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { deepFreeze } from './immutable';
import type { Attributes, Entity, Relationship, World } from './types';
import { validateNewWorld } from './validate';

type Obj = Record<string, unknown>;

const WORLD_FIELDS = new Set([
  'id',
  'name',
  'description',
  'sourceLabel',
  'isSynthetic',
  'schemaVersion',
  'flowTypes',
  'entities',
  'relationships',
  'datasetHash',
  'createdAt',
  'revision',
]);
const ENTITY_FIELDS = new Set(['key', 'type', 'typeLabel', 'name', 'description', 'attributes']);
const RELATIONSHIP_FIELDS = new Set([
  'key',
  'type',
  'typeLabel',
  'source',
  'destination',
  'attributes',
]);

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function setOwn(target: Obj, key: string, value: unknown): void {
  // defineProperty keeps an own "__proto__" key as data instead of setting the prototype.
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function nullProto(): Obj {
  return Object.create(null) as Obj;
}

/** Builds a null-prototype attribute map. Own "__proto__", "constructor" keys stay plain data. */
export function createAttributes(
  entries: Iterable<readonly [string, string]> | Readonly<Record<string, string>>,
): Attributes {
  const list: Iterable<readonly [string, string]> =
    Symbol.iterator in entries ? entries : Object.entries(entries);
  const out = nullProto();
  for (const [k, v] of list) setOwn(out, k, v);
  return out as Attributes;
}

function sortedAttributes(attrs: Attributes): Attributes {
  const out = nullProto();
  for (const k of Object.keys(attrs).sort(byCodeUnit)) setOwn(out, k, attrs[k]);
  return out as Attributes;
}

function canonicalEntity(e: Entity): Entity {
  const out = nullProto();
  out.key = e.key;
  out.type = e.type;
  out.typeLabel = e.typeLabel;
  out.name = e.name;
  if (e.description !== undefined) out.description = e.description;
  out.attributes = sortedAttributes(e.attributes);
  return out as unknown as Entity;
}

function canonicalRelationship(r: Relationship): Relationship {
  const out = nullProto();
  out.key = r.key;
  out.type = r.type;
  out.typeLabel = r.typeLabel;
  out.source = r.source;
  out.destination = r.destination;
  out.attributes = sortedAttributes(r.attributes);
  return out as unknown as Relationship;
}

/**
 * Returns a frozen copy with sorted collections and null-prototype attribute maps.
 * Integer-like attribute keys enumerate first in numeric order in this object form;
 * use serializeWorld for code-unit ordered text.
 * The 8 KB attribute bound and input size caps are enforced by P3.1 normalization, not here.
 */
export function canonicalizeWorld(world: World): World {
  const out = nullProto();
  out.id = world.id;
  out.name = world.name;
  if (world.description !== undefined) out.description = world.description;
  out.sourceLabel = world.sourceLabel;
  out.isSynthetic = world.isSynthetic;
  out.schemaVersion = world.schemaVersion;
  out.flowTypes = [...world.flowTypes].sort(byCodeUnit);
  out.entities = world.entities.map(canonicalEntity).sort((a, b) => byCodeUnit(a.key, b.key));
  out.relationships = world.relationships
    .map(canonicalRelationship)
    .sort((a, b) => byCodeUnit(a.key, b.key));
  if (world.datasetHash !== undefined) out.datasetHash = world.datasetHash;
  out.createdAt = world.createdAt;
  out.revision = world.revision;
  return deepFreeze(out as unknown as World);
}

/**
 * Canonical JSON text. Text is built from explicitly sorted entries, because JS object
 * enumeration lists integer-like keys ("2", "10") first in numeric order.
 */
export function serializeWorld(world: World): string {
  return stringify(canonicalizeWorld(world));
}

function stringify(value: unknown): string {
  if (Array.isArray(value)) return `[${(value as unknown[]).map(stringify).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const src = value as Obj;
    const parts = Object.keys(src)
      .sort(byCodeUnit)
      .map((k) => `${JSON.stringify(k)}:${stringify(src[k])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function rejectUnknown(
  issues: ValidationIssue[],
  o: Obj,
  allowed: ReadonlySet<string>,
  path: string,
): void {
  for (const k of Object.keys(o)) {
    if (!allowed.has(k))
      issues.push({ field: path === '' ? 'world' : path, issue: 'unknown_field' });
  }
}

/** Parses and strictly validates JSON text. Returns a frozen, canonical World. */
export function parseWorld(json: string): Result<World, ValidationError> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return err(validation([{ field: 'world', issue: 'invalid_json' }]));
  }
  const checked = validateNewWorld(data);
  if (!checked.ok) return checked;
  const w = data as Obj;
  const issues: ValidationIssue[] = [];
  rejectUnknown(issues, w, WORLD_FIELDS, '');
  if (!isCount(w.createdAt)) issues.push({ field: 'createdAt', issue: 'invalid_number' });
  if (!isCount(w.revision)) issues.push({ field: 'revision', issue: 'invalid_number' });
  (w.entities as Obj[]).forEach((e, idx) => {
    rejectUnknown(issues, e, ENTITY_FIELDS, `entities[${String(idx)}]`);
  });
  (w.relationships as Obj[]).forEach((r, idx) => {
    rejectUnknown(issues, r, RELATIONSHIP_FIELDS, `relationships[${String(idx)}]`);
  });
  if (issues.length > 0) return err(validation(issues));
  return ok(canonicalizeWorld(data as World));
}
