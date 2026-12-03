/**
 * Event envelope (R-8.2, design 10.5). Exactly these seven fields; there is no place for a
 * Supabase world id, user id, name or email, and any extra field is rejected. Payload builders
 * for the three types, salt generation and hashing belong to P11.2.
 *
 * `worldDatasetHash` is a required lower-case 0x + 64 hex string. R-8.2 does not say it may be
 * null. Events are only created for a completed world whose dataset hash was recomputed
 * (R-8.5 AC2), so a hash always exists. Accepting null later would not change existing output.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { canonicalize, CanonicalJsonError } from './canonicalJson';

export const EVENT_DOMAIN = 'dataworld.event';
export const EVENT_SCHEMA_VERSION = 1;
export const EVENT_TYPES = ['scenario_report', 'entity_state_change', 'dataset_snapshot'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type Hex32 = `0x${string}`;

export interface EventEnvelope {
  readonly domain: typeof EVENT_DOMAIN;
  readonly schemaVersion: typeof EVENT_SCHEMA_VERSION;
  readonly type: EventType;
  readonly worldDatasetHash: Hex32;
  /** Integer unix seconds. */
  readonly createdAt: number;
  readonly salt: Hex32;
  readonly data: Readonly<Record<string, unknown>>;
}

const HEX32 = /^0x[0-9a-f]{64}$/;
const FIELDS = ['domain', 'schemaVersion', 'type', 'worldDatasetHash', 'createdAt', 'salt', 'data'];
const INPUT_FIELDS = ['type', 'worldDatasetHash', 'createdAt', 'salt', 'data'];

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function read(record: Record<string, unknown>, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(record, key);
  return d !== undefined && 'value' in d ? d.value : undefined;
}

function checkFields(
  record: Record<string, unknown>,
  allowed: readonly string[],
  issues: ValidationIssue[],
): void {
  const own = Reflect.ownKeys(record);
  if (own.some((k) => typeof k === 'symbol' || !allowed.includes(k))) {
    issues.push({ field: 'envelope', issue: 'unexpected_field' });
  }
  for (const k of allowed) {
    if (!Object.hasOwn(record, k)) issues.push({ field: k, issue: 'missing' });
  }
}

function checkFixed(record: Record<string, unknown>, issues: ValidationIssue[]): void {
  if (Object.hasOwn(record, 'domain') && read(record, 'domain') !== EVENT_DOMAIN) {
    issues.push({ field: 'domain', issue: 'invalid' });
  }
  if (
    Object.hasOwn(record, 'schemaVersion') &&
    read(record, 'schemaVersion') !== EVENT_SCHEMA_VERSION
  ) {
    issues.push({ field: 'schemaVersion', issue: 'invalid' });
  }
}

function checkVariable(record: Record<string, unknown>, issues: ValidationIssue[]): void {
  const has = (k: string): boolean => Object.hasOwn(record, k);
  const type = read(record, 'type');
  if (has('type') && !EVENT_TYPES.some((t) => t === type)) {
    issues.push({ field: 'type', issue: 'invalid' });
  }
  const hash = read(record, 'worldDatasetHash');
  if (has('worldDatasetHash') && !(typeof hash === 'string' && HEX32.test(hash))) {
    issues.push({ field: 'worldDatasetHash', issue: 'invalid' });
  }
  const createdAt = read(record, 'createdAt');
  if (
    has('createdAt') &&
    !(typeof createdAt === 'number' && Number.isSafeInteger(createdAt) && createdAt >= 0)
  ) {
    issues.push({ field: 'createdAt', issue: 'invalid' });
  }
  const salt = read(record, 'salt');
  if (has('salt') && !(typeof salt === 'string' && HEX32.test(salt))) {
    issues.push({ field: 'salt', issue: 'invalid' });
  }
  if (has('data')) {
    const data = read(record, 'data');
    if (!isPlainRecord(data)) {
      issues.push({ field: 'data', issue: 'not_an_object' });
    } else {
      try {
        // Wrap in an object so `data` is checked at the depth it has inside the envelope.
        canonicalize({ data });
      } catch (e) {
        if (!(e instanceof CanonicalJsonError)) throw e;
        issues.push({ field: 'data', issue: e.code });
      }
    }
  }
}

/** Strictly validates a complete envelope (all seven fields, nothing else). */
export function validateEnvelope(input: unknown): Result<EventEnvelope, ValidationError> {
  if (!isPlainRecord(input)) {
    return err(validation([{ field: 'envelope', issue: 'not_an_object' }]));
  }
  const issues: ValidationIssue[] = [];
  checkFields(input, FIELDS, issues);
  checkFixed(input, issues);
  checkVariable(input, issues);
  if (issues.length > 0) return err(validation(issues));
  return ok({
    domain: EVENT_DOMAIN,
    schemaVersion: EVENT_SCHEMA_VERSION,
    type: read(input, 'type') as EventType,
    worldDatasetHash: read(input, 'worldDatasetHash') as Hex32,
    createdAt: read(input, 'createdAt') as number,
    salt: read(input, 'salt') as Hex32,
    data: read(input, 'data') as Record<string, unknown>,
  });
}

/**
 * Builds an envelope from the five caller-supplied fields; `domain` and `schemaVersion` are
 * fixed here. Any other field (for example a world id, user id, name or email) is rejected.
 */
export function buildEnvelope(input: unknown): Result<EventEnvelope, ValidationError> {
  if (!isPlainRecord(input)) {
    return err(validation([{ field: 'envelope', issue: 'not_an_object' }]));
  }
  const issues: ValidationIssue[] = [];
  checkFields(input, INPUT_FIELDS, issues);
  checkVariable(input, issues);
  if (issues.length > 0) return err(validation(issues));
  return validateEnvelope({
    domain: EVENT_DOMAIN,
    schemaVersion: EVENT_SCHEMA_VERSION,
    type: read(input, 'type'),
    worldDatasetHash: read(input, 'worldDatasetHash'),
    createdAt: read(input, 'createdAt'),
    salt: read(input, 'salt'),
    data: read(input, 'data'),
  });
}

/** Validates the envelope and returns its canonical JSON text (the text that is stored). */
export function canonicalizeEnvelope(input: unknown): Result<string, ValidationError> {
  const checked = validateEnvelope(input);
  if (!checked.ok) return checked;
  try {
    return ok(canonicalize(checked.value));
  } catch (e) {
    if (!(e instanceof CanonicalJsonError)) throw e;
    return err(validation([{ field: 'data', issue: e.code }]));
  }
}
