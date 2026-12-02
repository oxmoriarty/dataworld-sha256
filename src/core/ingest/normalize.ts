/**
 * Pure, deterministic and idempotent normalization of imported text (R-2.5, design 5.10).
 * Keys are never truncated, because that would change identity. Free text is truncated by code
 * point and the caller is told, so it can warn.
 */
import { createAttributes } from '../model/serialize';
import type { Attributes } from '../model/types';
import { MAX_ATTRIBUTES_BYTES, MAX_CELL_CHARS, MAX_KEY_CHARS } from './limits';

/** Default type for a blank type cell. */
export const UNKNOWN_TYPE = 'unknown';

// Bidi controls: U+202A-202E, U+2066-2069, U+200E, U+200F, U+061C. Other format characters
// (for example ZWJ, needed by emoji sequences) are kept on purpose.
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/gu;
// Control characters that are not whitespace (tab, newline and similar are handled separately).
const CONTROL_NON_SPACE = /(?!\s)\p{Cc}/gu;
// Control characters other than tab and newline, used for free text.
const CONTROL_FOR_TEXT = /(?![\t\n])\p{Cc}/gu;

/** Identifier-like text: ids, endpoints, attribute keys. Case is preserved. */
export function normalizeId(input: string): string {
  return input
    .replace(BIDI, '')
    .replace(CONTROL_NON_SPACE, '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim();
}

export interface NormalizedType {
  /** Lower-case slug with whitespace runs replaced by "_". */
  readonly type: string;
  /** The normalized original, kept for display. */
  readonly typeLabel: string;
  /** True when the input was blank and the default was used. */
  readonly defaulted: boolean;
}

export function normalizeType(input: string): NormalizedType {
  const label = normalizeId(input);
  if (label === '') return { type: UNKNOWN_TYPE, typeLabel: UNKNOWN_TYPE, defaulted: true };
  const type = label.toLowerCase().normalize('NFC').replace(/ /gu, '_');
  return { type, typeLabel: label, defaulted: false };
}

export interface NormalizedText {
  readonly value: string;
  /** True when the text was cut to MAX_CELL_CHARS code points. */
  readonly truncated: boolean;
}

/**
 * Names, descriptions and attribute values. Trims, applies NFC, removes control and bidi
 * characters, converts CRLF and CR to LF, and keeps internal tabs and newlines unchanged.
 */
export function normalizeText(input: string, maxChars: number = MAX_CELL_CHARS): NormalizedText {
  const cleaned = input
    .replace(/\r\n?/gu, '\n')
    .replace(BIDI, '')
    .replace(CONTROL_FOR_TEXT, '')
    .normalize('NFC')
    .trim();
  const points = Array.from(cleaned);
  if (points.length <= maxChars) return { value: cleaned, truncated: false };
  return { value: points.slice(0, maxChars).join('').trimEnd(), truncated: true };
}

/** Attribute keys are normalized like ids. */
export function normalizeAttributeKey(input: string): string {
  return normalizeId(input);
}

/** True when a key is longer than the key limit (counted in UTF-16 code units, as the model does). */
export function keyTooLong(key: string): boolean {
  return key.length > MAX_KEY_CHARS;
}

/** `rel:<source>|<type>|<destination>|<n>` with n the 1-based occurrence of the triple (R-2.5). */
export function relationshipKey(
  source: string,
  type: string,
  destination: string,
  n: number,
): string {
  return `rel:${source}|${type}|${destination}|${String(n)}`;
}

export interface RelationshipTriple {
  readonly source: string;
  readonly type: string;
  readonly destination: string;
}

/**
 * Assigns keys in input order. The nth repeat of a rendered `rel:s|t|d` prefix gets n. Counting on
 * the rendered prefix (not the structured triple) keeps keys unique even when a part contains "|".
 * The last segment is always digits, so two different prefixes can never render the same key.
 * Callers must still run `keyTooLong` on the assembled key.
 */
export function assignRelationshipKeys(triples: readonly RelationshipTriple[]): string[] {
  const seen = new Map<string, number>();
  return triples.map((t) => {
    const prefix = relationshipKey(t.source, t.type, t.destination, 0).slice(0, -2);
    const n = (seen.get(prefix) ?? 0) + 1;
    seen.set(prefix, n);
    return relationshipKey(t.source, t.type, t.destination, n);
  });
}

/**
 * UTF-8 bytes of the stored object form: JSON.stringify of the attribute object with keys in
 * code-unit order and no whitespace, for example {"a":"1","b":"2"}. This is the same text the
 * model serializes and the P16 CHECK on the attributes column ("serialized size at most 8 KB",
 * design 4.2) must measure, so the 8192 boundary here is the one in R-2.5 AC3.
 */
export function attributesSizeBytes(attributes: Attributes): number {
  const body = Object.keys(attributes)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${JSON.stringify(attributes[k])}`)
    .join(',');
  return new TextEncoder().encode(`{${body}}`).length;
}

export function attributesTooLarge(attributes: Attributes): boolean {
  return attributesSizeBytes(attributes) > MAX_ATTRIBUTES_BYTES;
}

/**
 * Builds an attribute map from raw pairs. Keys and values are normalized; the map is
 * null-prototype. Nothing is dropped silently: when two raw keys normalize to the same key the
 * later value wins and the key is listed in `collidedKeys` (once per key); a key that normalizes
 * to "" is kept and `hasEmptyKey` is set. P3.2 must report both as issues.
 */
export function buildAttributes(pairs: Iterable<readonly [string, string]>): {
  readonly attributes: Attributes;
  readonly truncatedKeys: readonly string[];
  readonly collidedKeys: readonly string[];
  readonly hasEmptyKey: boolean;
} {
  const out: [string, string][] = [];
  const truncatedKeys: string[] = [];
  const collidedKeys: string[] = [];
  const seen = new Set<string>();
  let hasEmptyKey = false;
  for (const [rawKey, rawValue] of pairs) {
    const key = normalizeAttributeKey(rawKey);
    const text = normalizeText(rawValue);
    if (text.truncated) truncatedKeys.push(key);
    if (key === '') hasEmptyKey = true;
    if (seen.has(key) && !collidedKeys.includes(key)) collidedKeys.push(key);
    seen.add(key);
    out.push([key, text.value]);
  }
  return { attributes: createAttributes(out), truncatedKeys, collidedKeys, hasEmptyKey };
}
