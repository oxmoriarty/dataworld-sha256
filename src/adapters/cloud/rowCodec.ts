/**
 * Column codecs shared by the row mappers. Every function validates one value and either returns
 * it in the target representation or reports through the `FailSink` (a typed `RowValidationError`
 * when writing, a typed `DataIntegrityError` when reading). Nothing here sends or receives data.
 *
 * Decisions, each checked against `supabase/migrations/0001` to `0003`:
 * - Lengths count Unicode code points, as PostgreSQL `char_length` does. (Core validators count
 *   UTF-16 units, which is stricter for astral characters and never looser.)
 * - U+0000 is rejected: PostgreSQL `text` and `jsonb` cannot store it.
 * - Lone UTF-16 surrogates are rejected: they have no UTF-8 encoding, so the request body would
 *   silently change them, and `jsonb` refuses the escape.
 * - Hex values are lower-case `0x` + exact digits. Upper case is never normalized, because the
 *   database CHECKs are lower-case and a silent rewrite would alter evidence.
 * - `bigint` columns travel as canonical decimal strings (no sign, no leading zeros, at most
 *   2^63 - 1). A JSON number above 2^53 - 1 is not read: JavaScript would already have rounded it.
 * - Timestamps are milliseconds since the Unix epoch in core and ISO 8601 `timestamptz` in rows.
 */
import type { FailSink } from './rowErrors';

export type Rec = Readonly<Record<string, unknown>>;

export const INT4_MAX = 2147483647;
export const BIGINT_MAX = 9223372036854775807n;
/** 9999-12-31T23:59:59.999Z. Keeps the ISO text at four year digits. */
export const MAX_TIMESTAMP_MS = 253402300799999;

export const ATTRIBUTES_JSONB_MAX_BYTES = 8592;
export const POSITIONS_JSONB_MAX_BYTES = 524288;
export const CHANGES_JSONB_MAX_BYTES = 262144;
export const CANONICAL_JSON_MAX_BYTES = 1048576;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const CANONICAL_UINT = /^(?:0|[1-9][0-9]*)$/;
const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/;

export function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Own data property only, so a `__proto__` column or inherited member is never read. */
export function ownValue(rec: Rec, name: string): { found: boolean; value: unknown } {
  const d = Object.getOwnPropertyDescriptor(rec, name);
  return d !== undefined && 'value' in d
    ? { found: true, value: d.value }
    : { found: false, value: undefined };
}

/** The value of a column of a read row. A column that is absent altogether is an integrity error. */
export function column(s: FailSink, row: Rec, name: string): unknown {
  const r = ownValue(row, name);
  if (!r.found) return s.fail(name, 'missing');
  return r.value;
}

export function checkText(s: FailSink, name: string, v: string): void {
  if (v.includes('\u0000')) s.fail(name, 'nul_character');
  if (LONE_SURROGATE.test(v)) s.fail(name, 'lone_surrogate');
}

function codePointLength(v: string): number {
  return Array.from(v).length;
}

/** Text of 1+ code points within [min, max]. */
export function str(s: FailSink, name: string, v: unknown, min: number, max: number): string {
  if (typeof v !== 'string') return s.fail(name, 'wrong_type');
  checkText(s, name, v);
  if (v.length < min) return s.fail(name, 'too_short');
  // UTF-16 length is an upper bound of the code point count, so counting is only needed above max.
  if (v.length > max && codePointLength(v) > max) return s.fail(name, 'too_long');
  return v;
}

/** `null` and `undefined` mean absent. */
export function optStr(s: FailSink, name: string, v: unknown, max: number): string | undefined {
  if (v === null || v === undefined) return undefined;
  return str(s, name, v, 0, max);
}

export function uuid(s: FailSink, name: string, v: unknown): string {
  if (typeof v !== 'string') return s.fail(name, 'wrong_type');
  if (!UUID.test(v)) return s.fail(name, 'bad_format');
  return v;
}

export function optUuid(s: FailSink, name: string, v: unknown): string | null {
  return v === null || v === undefined ? null : uuid(s, name, v);
}

export function bool(s: FailSink, name: string, v: unknown): boolean {
  return typeof v === 'boolean' ? v : s.fail(name, 'wrong_type');
}

export function int(s: FailSink, name: string, v: unknown, min: number, max = INT4_MAX): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) return s.fail(name, 'wrong_type');
  if (v < min || v > max) return s.fail(name, 'out_of_range');
  return v;
}

export function oneOf<T extends string>(
  s: FailSink,
  name: string,
  v: unknown,
  allowed: readonly T[],
): T {
  if (typeof v !== 'string') return s.fail(name, 'wrong_type');
  const hit = allowed.find((a) => a === v);
  return hit ?? s.fail(name, 'invalid_value');
}

/** A column that must hold one fixed value (schema version, chain id). */
export function exact<T extends string | number>(
  s: FailSink,
  name: string,
  v: unknown,
  expected: T,
): T {
  return v === expected ? expected : s.fail(name, 'invalid_value');
}

/** Lower-case `0x` followed by exactly `bytes * 2` hex digits. */
export function hex(s: FailSink, name: string, v: unknown, bytes: number): `0x${string}` {
  if (typeof v !== 'string') return s.fail(name, 'wrong_type');
  if (v.length !== 2 + bytes * 2 || !v.startsWith('0x') || !/^[0-9a-f]+$/.test(v.slice(2))) {
    return s.fail(name, 'bad_format');
  }
  return v as `0x${string}`;
}

/**
 * A `bigint` column as a canonical decimal string. Reads accept a string, or a JSON number only
 * when it is a safe integer (a larger number was already rounded by JSON.parse).
 */
export function bigintText(s: FailSink, name: string, v: unknown): string {
  let text: string;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v) || v < 0) return s.fail(name, 'out_of_range');
    text = String(v);
  } else if (typeof v === 'string') {
    text = v;
  } else {
    return s.fail(name, 'wrong_type');
  }
  if (!CANONICAL_UINT.test(text)) return s.fail(name, 'bad_format');
  if (text.length > 19 || BigInt(text) > BIGINT_MAX) return s.fail(name, 'out_of_range');
  return text;
}

export function optBigintText(s: FailSink, name: string, v: unknown): string | undefined {
  return v === null || v === undefined ? undefined : bigintText(s, name, v);
}

/** Core milliseconds to the ISO text sent to PostgREST. */
export function msToTimestamp(s: FailSink, name: string, v: unknown): string {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) return s.fail(name, 'wrong_type');
  if (v < 0 || v > MAX_TIMESTAMP_MS) return s.fail(name, 'out_of_range');
  return new Date(v).toISOString();
}

/**
 * A `timestamptz` value read from PostgREST to core milliseconds. Sub-millisecond digits are
 * truncated (a value written from milliseconds has none). Impossible calendar dates, a missing
 * offset, and instants before 1970 are rejected.
 */
export function timestampToMs(s: FailSink, name: string, v: unknown): number {
  if (typeof v !== 'string') return s.fail(name, 'wrong_type');
  const m = TIMESTAMP.exec(v);
  if (!m) return s.fail(name, 'bad_format');
  const [, y, mo, d, h, mi, se, frac, zone] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(se);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return s.fail(name, 'invalid_value');
  }
  const ms = frac === undefined ? 0 : Number(frac.padEnd(3, '0').slice(0, 3));
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1) {
    return s.fail(name, 'invalid_value');
  }
  if (check.getUTCDate() !== day) return s.fail(name, 'invalid_value');
  let offsetMinutes = 0;
  if (zone !== undefined && zone !== 'Z') {
    const digits = zone.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2));
    const om = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    if (oh > 23 || om > 59) return s.fail(name, 'invalid_value');
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (oh * 60 + om);
  }
  const instant = utc - offsetMinutes * 60000;
  if (instant < 0 || instant > MAX_TIMESTAMP_MS) return s.fail(name, 'out_of_range');
  return instant;
}

export function stringArray(s: FailSink, name: string, v: unknown): string[] {
  if (!Array.isArray(v)) return s.fail(name, 'wrong_type');
  return (v as unknown[]).map((item) => {
    if (typeof item !== 'string') return s.fail(name, 'wrong_type');
    checkText(s, name, item);
    return item;
  });
}

/** A fresh null-prototype object, so keys such as `__proto__` stay plain data. */
export function nullProto<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

export function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** `jsonb` attribute map: an object of string values. Returns a null-prototype copy. */
export function attributes(s: FailSink, name: string, v: unknown): Record<string, string> {
  if (!isRecord(v)) return s.fail(name, 'wrong_type');
  const out = nullProto<string>();
  for (const key of Object.keys(v)) {
    checkText(s, name, key);
    const value = ownValue(v, key).value;
    if (typeof value !== 'string') return s.fail(name, 'wrong_type');
    checkText(s, name, value);
    setOwn(out, key, value);
  }
  if (jsonbTextBytes(out) > ATTRIBUTES_JSONB_MAX_BYTES) return s.fail(name, 'size_limit');
  return out;
}

/** UTF-8 byte length of a well-formed string. */
export function utf8Bytes(v: string): number {
  let n = 0;
  for (const ch of v) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

function jsonStringBytes(v: string): number {
  let n = 2;
  for (const ch of v) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === '\\' || cp === 8 || cp === 9 || cp === 10 || cp === 12 || cp === 13) {
      n += 2;
    } else if (cp < 0x20) {
      n += 6;
    } else {
      n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
  }
  return n;
}

/** PostgreSQL `numeric` text of a finite JS number: plain decimal digits, no exponent. */
export function numericText(n: number): string {
  const text = String(n);
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!m) return text;
  const [, sign = '', whole = '', fraction = '', exponent = '0'] = m;
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return sign + digits + '0'.repeat(point - digits.length);
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * The length in bytes of `value::text` for a `jsonb` column, the quantity the size CHECKs measure.
 * `jsonb` prints `": "` after a key and `", "` between items. Key order does not change the length.
 */
export function jsonbTextBytes(value: unknown): number {
  if (value === null) return 4;
  if (typeof value === 'boolean') return value ? 4 : 5;
  if (typeof value === 'number') return numericText(value).length;
  if (typeof value === 'string') return jsonStringBytes(value);
  if (Array.isArray(value)) {
    const items = value as unknown[];
    let n = 2;
    items.forEach((item, i) => {
      n += jsonbTextBytes(item) + (i > 0 ? 2 : 0);
    });
    return n;
  }
  if (isRecord(value)) {
    let n = 2;
    Object.keys(value).forEach((k, i) => {
      n += jsonStringBytes(k) + 2 + jsonbTextBytes(ownValue(value, k).value) + (i > 0 ? 2 : 0);
    });
    return n;
  }
  return 0;
}
