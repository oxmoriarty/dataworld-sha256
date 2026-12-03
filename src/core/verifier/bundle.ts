/**
 * Verification bundle format v1 (design 10.7, R-10.3, R-19.3). A bundle is a persisted, shared
 * file, so the format is strict and closed:
 *
 * - at most 1 MiB of UTF-8, valid JSON, no `__proto__` key anywhere, bounded nesting;
 * - exactly the fields below, nothing else. A Supabase id, user id, name, email or world id has
 *   no field to live in, and any extra field makes the whole bundle invalid (R-10.3 AC3);
 * - lower-case hex for hashes, salt and addresses;
 * - `canonicalJson` is kept as the exact string that was hashed. It is only checked to be valid,
 *   prototype-safe JSON here. Whether it hashes to `eventHash` is verification's job, so a
 *   modified payload gives `mismatch` rather than a parse error (R-10.3 AC1).
 *
 * Pure: no network, no storage, no DOM. The importer (`parseVerificationBundle`) never throws.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { EVENT_TYPES, type EventType } from '../events/envelope';
import { parseJsonSafely } from '../events/safeJson';

export const BUNDLE_FORMAT = 'dataworld.verification-bundle';
export const BUNDLE_VERSION = 1;
export const MAX_BUNDLE_BYTES = 1024 * 1024;
export const MAX_BUNDLE_TRANSACTIONS = 50;
export const MAX_INSTRUCTIONS_LENGTH = 2000;

export const BUNDLE_INSTRUCTIONS =
  'This file lets anyone check that an event record was anchored on Base Sepolia. ' +
  'Open the Verify page in Data World while logged in, import this file and run the check. ' +
  'The file contains the private salt and the full event record, so share it deliberately.';

export interface BundleTransaction {
  readonly txHash: string;
  /** Decimal block number, when known. */
  readonly blockNumber?: string;
}

export interface VerificationBundle {
  readonly format: typeof BUNDLE_FORMAT;
  readonly version: typeof BUNDLE_VERSION;
  readonly eventType: EventType;
  readonly canonicalJson: string;
  readonly salt: string;
  readonly eventHash: string;
  readonly chainId: number;
  readonly contract: string;
  readonly submitter: string;
  readonly transactions: readonly BundleTransaction[];
  readonly instructions: string;
}

const HEX32 = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const BLOCK_NUMBER = /^(?:0|[1-9][0-9]{0,18})$/;

const FIELDS = [
  'format',
  'version',
  'eventType',
  'canonicalJson',
  'salt',
  'eventHash',
  'chainId',
  'contract',
  'submitter',
  'transactions',
  'instructions',
] as const;
const TX_FIELDS = ['txHash', 'blockNumber'] as const;

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Own data property only; never reads the prototype chain. */
function read(record: Record<string, unknown>, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(record, key);
  return d !== undefined && 'value' in d ? d.value : undefined;
}

function checkKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[],
  prefix: string,
  issues: ValidationIssue[],
): void {
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key === 'symbol' || !allowed.includes(key)) {
      // The field name is not echoed: it is attacker-controlled text.
      issues.push({ field: prefix === '' ? 'bundle' : prefix, issue: 'unexpected_field' });
      break;
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(record, key)) issues.push({ field: prefix + key, issue: 'missing' });
  }
}

function checkTransactions(value: unknown, issues: ValidationIssue[]): BundleTransaction[] {
  const out: BundleTransaction[] = [];
  if (!Array.isArray(value)) {
    issues.push({ field: 'transactions', issue: 'invalid' });
    return out;
  }
  if (value.length > MAX_BUNDLE_TRANSACTIONS) {
    issues.push({ field: 'transactions', issue: 'too_many' });
    return out;
  }
  (value as unknown[]).forEach((item, i) => {
    const at = `transactions[${String(i)}]`;
    if (!isPlainRecord(item)) {
      issues.push({ field: at, issue: 'invalid' });
      return;
    }
    checkKeys(item, TX_FIELDS, ['txHash'], `${at}.`, issues);
    const txHash = read(item, 'txHash');
    if (typeof txHash !== 'string' || !HEX32.test(txHash)) {
      issues.push({ field: `${at}.txHash`, issue: 'invalid' });
      return;
    }
    if (Object.hasOwn(item, 'blockNumber')) {
      const block = read(item, 'blockNumber');
      if (typeof block !== 'string' || !BLOCK_NUMBER.test(block)) {
        issues.push({ field: `${at}.blockNumber`, issue: 'invalid' });
        return;
      }
      out.push({ txHash, blockNumber: block });
      return;
    }
    out.push({ txHash });
  });
  return out;
}

/** Validates an already-parsed bundle object. Returns a fresh, frozen-shape copy. */
export function validateBundleObject(input: unknown): Result<VerificationBundle, ValidationError> {
  if (!isPlainRecord(input)) return err(validation([{ field: 'bundle', issue: 'not_an_object' }]));
  const issues: ValidationIssue[] = [];
  checkKeys(input, FIELDS, FIELDS, '', issues);

  if (Object.hasOwn(input, 'format') && read(input, 'format') !== BUNDLE_FORMAT) {
    issues.push({ field: 'format', issue: 'unsupported_format' });
  }
  if (Object.hasOwn(input, 'version') && read(input, 'version') !== BUNDLE_VERSION) {
    issues.push({ field: 'version', issue: 'unsupported_version' });
  }
  const eventType = read(input, 'eventType');
  if (Object.hasOwn(input, 'eventType') && !EVENT_TYPES.some((t) => t === eventType)) {
    issues.push({ field: 'eventType', issue: 'invalid' });
  }
  const canonicalJson = read(input, 'canonicalJson');
  if (Object.hasOwn(input, 'canonicalJson')) {
    if (typeof canonicalJson !== 'string' || canonicalJson === '') {
      issues.push({ field: 'canonicalJson', issue: 'invalid' });
    } else {
      const parsed = parseJsonSafely(canonicalJson);
      if (!parsed.ok) issues.push({ field: 'canonicalJson', issue: parsed.reason });
      else if (!isPlainRecord(parsed.value)) {
        issues.push({ field: 'canonicalJson', issue: 'not_an_object' });
      }
    }
  }
  for (const [field, pattern] of [
    ['salt', HEX32],
    ['eventHash', HEX32],
    ['contract', ADDRESS],
    ['submitter', ADDRESS],
  ] as const) {
    const v = read(input, field);
    if (Object.hasOwn(input, field) && !(typeof v === 'string' && pattern.test(v))) {
      issues.push({ field, issue: 'invalid' });
    }
  }
  const chainId = read(input, 'chainId');
  if (
    Object.hasOwn(input, 'chainId') &&
    !(typeof chainId === 'number' && Number.isSafeInteger(chainId) && chainId > 0)
  ) {
    issues.push({ field: 'chainId', issue: 'invalid' });
  }
  const instructions = read(input, 'instructions');
  if (
    Object.hasOwn(input, 'instructions') &&
    !(typeof instructions === 'string' && instructions.length <= MAX_INSTRUCTIONS_LENGTH)
  ) {
    issues.push({ field: 'instructions', issue: 'invalid' });
  }
  const transactions = Object.hasOwn(input, 'transactions')
    ? checkTransactions(read(input, 'transactions'), issues)
    : [];

  if (issues.length > 0) return err(validation(issues));
  return ok({
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    eventType: eventType as EventType,
    canonicalJson: canonicalJson as string,
    salt: read(input, 'salt') as string,
    eventHash: read(input, 'eventHash') as string,
    chainId: chainId as number,
    contract: read(input, 'contract') as string,
    submitter: read(input, 'submitter') as string,
    transactions,
    instructions: instructions as string,
  });
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Imports a bundle file's text. Strict: any problem rejects the whole bundle. */
export function parseVerificationBundle(text: string): Result<VerificationBundle, ValidationError> {
  if (typeof text !== 'string') return err(validation([{ field: 'bundle', issue: 'invalid' }]));
  // Cheap bound first: a UTF-8 character is at least one byte, so this never rejects a valid file.
  if (text.length > MAX_BUNDLE_BYTES || utf8Length(text) > MAX_BUNDLE_BYTES) {
    return err(validation([{ field: 'bundle', issue: 'too_large' }]));
  }
  const parsed = parseJsonSafely(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  if (!parsed.ok) return err(validation([{ field: 'bundle', issue: parsed.reason }]));
  return validateBundleObject(parsed.value);
}

export interface BundleInput {
  readonly eventType: EventType;
  readonly canonicalJson: string;
  readonly salt: string;
  readonly eventHash: string;
  readonly chainId: number;
  readonly contract: string;
  readonly submitter: string;
  readonly transactions?: readonly BundleTransaction[];
}

/** Builds a bundle from the six facts of an event. Anything else cannot be passed in. */
export function buildVerificationBundle(
  input: BundleInput,
): Result<VerificationBundle, ValidationError> {
  const built = validateBundleObject({
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    eventType: input.eventType,
    canonicalJson: input.canonicalJson,
    salt: input.salt,
    eventHash: input.eventHash,
    chainId: input.chainId,
    contract: input.contract,
    submitter: input.submitter,
    transactions: (input.transactions ?? []).map((t) =>
      t.blockNumber === undefined
        ? { txHash: t.txHash }
        : { txHash: t.txHash, blockNumber: t.blockNumber },
    ),
    instructions: BUNDLE_INSTRUCTIONS,
  });
  if (!built.ok) return built;
  const text = serializeVerificationBundle(built.value);
  return utf8Length(text) > MAX_BUNDLE_BYTES
    ? err(validation([{ field: 'bundle', issue: 'too_large' }]))
    : built;
}

export function serializeVerificationBundle(bundle: VerificationBundle): string {
  return JSON.stringify(bundle, null, 2);
}
