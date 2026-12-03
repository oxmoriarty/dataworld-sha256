/**
 * Size of a JSON value as PostgreSQL prints it (`jsonb::text`), in UTF-8 bytes. Migration 0001
 * limits `scenario_results.result` and `impact_reports.report` with
 * `octet_length(result::text) <= 1048576`. `jsonb::text` writes one space after every `:` and
 * `,`, so it is a little longer than `JSON.stringify`. Measuring in the same form means a value
 * accepted here is never rejected by the column check.
 *
 * Pure. Depth is bounded, so a hostile value cannot overflow the stack.
 */
import type { JsonValue } from './types';

/** Largest stored result or report: 1 MiB, as in the column checks. */
export const RECORD_JSON_MAX_BYTES = 1048576;

const MAX_DEPTH = 64;

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

/** Bytes of the `jsonb::text` form, or `Infinity` when the value is deeper than 64 levels. */
export function jsonbTextBytes(value: JsonValue): number {
  // Strings count as JSON.stringify writes them; jsonb prints the same escapes.
  const walk = (v: JsonValue, depth: number): number => {
    if (v === null) return 4;
    if (typeof v === 'string') return utf8Length(JSON.stringify(v));
    if (typeof v === 'number') return String(v).length;
    if (typeof v === 'boolean') return v ? 4 : 5;
    if (depth >= MAX_DEPTH) return Infinity;
    if (Array.isArray(v)) {
      let n = 2;
      const list = v as readonly JsonValue[];
      for (let i = 0; i < list.length; i++) {
        n += walk(list[i] ?? null, depth + 1) + (i > 0 ? 2 : 0);
        if (n === Infinity) return n;
      }
      return n;
    }
    const obj = v as Readonly<Record<string, JsonValue>>;
    let n = 2;
    let first = true;
    for (const k of Object.keys(obj)) {
      n += utf8Length(JSON.stringify(k)) + 2 + walk(obj[k] ?? null, depth + 1) + (first ? 0 : 2);
      first = false;
      if (n === Infinity) return n;
    }
    return n;
  };
  return walk(value, 0);
}

/** True when `v` is built only from strings, finite numbers, booleans, null, arrays and plain objects. */
export function isJsonValue(v: unknown, depth = 0): v is JsonValue {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'object' || depth >= MAX_DEPTH) return false;
  if (Array.isArray(v)) return (v as unknown[]).every((x) => isJsonValue(x, depth + 1));
  const proto: unknown = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.keys(v).every((k) => isJsonValue((v as Record<string, unknown>)[k], depth + 1));
}
