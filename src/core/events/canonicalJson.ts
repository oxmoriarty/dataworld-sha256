/**
 * Canonical JSON for provenance events (R-8.2, design 10.5): RFC 8785 (JCS) restricted to
 * strings, safe integers, booleans, null, arrays and plain objects. Pure; no I/O, no hashing.
 *
 * Decisions (each is covered by a test):
 * - Strings and object keys are NFC-normalized before serialization (R-8.2). Two keys of one
 *   object that become equal after NFC throw `duplicate_key`; nothing is dropped silently.
 * - Keys are sorted by UTF-16 code units, not by locale or code point (RFC 8785 3.2.3).
 *   String `<` in ECMAScript compares code units, so the comparator below is exact.
 * - String escaping follows RFC 8785 3.2.2.2 (= ECMA-262 QuoteJSONString): `"` and `\`,
 *   `\b \t \n \f \r`, other U+0000..U+001F as lowercase `\u00xx`. Everything else, including
 *   `/`, U+007F and non-ASCII, is emitted as is. It is written by hand and does not use
 *   JSON.stringify.
 * - Lone surrogates are rejected (`lone_surrogate`). RFC 8785 3.2.2.2 says an implementation
 *   MUST terminate with an error, because they cannot be encoded as UTF-8.
 * - Numbers: only safe integers (|n| <= 2^53 - 1). NaN and +-Infinity (`non_finite_number`),
 *   fractions (`non_integer_number`) and larger integers (`unsafe_integer`) throw. JCS would
 *   print -0 as `0`; to avoid two inputs with one output hiding a bug, -0 is rejected
 *   (`negative_zero`). Safe integers print as plain decimal digits, which is what RFC 8785
 *   3.2.2.3 (ECMA-262 Number::toString) gives for them.
 * - Objects: plain `Object.prototype` objects and null-prototype objects (the model's
 *   attribute maps, see core/model/serialize.ts) are accepted. Accessors, symbol keys and
 *   non-enumerable properties are rejected. `__proto__` is an ordinary data key: values are
 *   read from property descriptors, never through the prototype setter.
 * - Arrays must be dense and have only index properties (`sparse_array`).
 * - Rejected types: undefined, bigint, symbol, function, Date, Map, Set, class instances,
 *   boxed primitives, typed arrays (`unsupported_type`; `undefined` has its own code).
 * - Cycles throw `cycle`. The same object referenced twice without a cycle is fine.
 * - Depth: at most MAX_DEPTH nested arrays/objects (`max_depth_exceeded`). Recursion is
 *   therefore bounded and cannot overflow the stack.
 * - No whitespace is emitted. Error messages are fixed and never contain input values or keys.
 */

export const MAX_DEPTH = 64;

export type CanonicalJsonErrorCode =
  | 'undefined_value'
  | 'unsupported_type'
  | 'non_finite_number'
  | 'non_integer_number'
  | 'unsafe_integer'
  | 'negative_zero'
  | 'lone_surrogate'
  | 'duplicate_key'
  | 'sparse_array'
  | 'cycle'
  | 'max_depth_exceeded';

const MESSAGES: Readonly<Record<CanonicalJsonErrorCode, string>> = {
  undefined_value: 'The value contains undefined, which cannot be serialized.',
  unsupported_type: 'The value contains a type that cannot be serialized.',
  non_finite_number: 'The value contains NaN or Infinity, which cannot be serialized.',
  non_integer_number: 'The value contains a number that is not an integer.',
  unsafe_integer: 'The value contains an integer outside the safe integer range.',
  negative_zero: 'The value contains negative zero, which cannot be serialized.',
  lone_surrogate: 'The value contains an unpaired surrogate code unit.',
  duplicate_key: 'An object contains two keys that are equal after normalization.',
  sparse_array: 'The value contains an array with missing elements.',
  cycle: 'The value contains a circular reference.',
  max_depth_exceeded: 'The value is nested too deeply.',
};

/** Thrown for any input the canonical form does not allow. Carries a code, never user data. */
export class CanonicalJsonError extends Error {
  readonly code: CanonicalJsonErrorCode;

  constructor(code: CanonicalJsonErrorCode) {
    super(MESSAGES[code]);
    this.name = 'CanonicalJsonError';
    this.code = code;
  }
}

const SHORT_ESCAPES: Readonly<Record<number, string>> = {
  0x08: '\\b',
  0x09: '\\t',
  0x0a: '\\n',
  0x0c: '\\f',
  0x0d: '\\r',
  0x22: '\\"',
  0x5c: '\\\\',
};

function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** NFC-normalizes, rejects lone surrogates, then quotes per RFC 8785 3.2.2.2. */
function quote(raw: string): string {
  if (hasLoneSurrogate(raw)) throw new CanonicalJsonError('lone_surrogate');
  return quoteNormalized(raw.normalize('NFC'));
}

function quoteNormalized(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const short = SHORT_ESCAPES[c];
    if (short !== undefined) out += short;
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += s.charAt(i);
  }
  return out + '"';
}

function serializeNumber(n: number): string {
  if (!Number.isFinite(n)) throw new CanonicalJsonError('non_finite_number');
  if (!Number.isInteger(n)) throw new CanonicalJsonError('non_integer_number');
  if (Object.is(n, -0)) throw new CanonicalJsonError('negative_zero');
  if (!Number.isSafeInteger(n)) throw new CanonicalJsonError('unsafe_integer');
  return String(n);
}

/** Own data property value, read without invoking getters or the `__proto__` accessor. */
function dataValue(target: object, key: string | symbol): unknown {
  const d = Object.getOwnPropertyDescriptor(target, key);
  if (d === undefined || !('value' in d) || d.enumerable !== true) {
    throw new CanonicalJsonError('unsupported_type');
  }
  return d.value;
}

function serializeArray(arr: readonly unknown[], depth: number, ancestors: Set<object>): string {
  // Holes make a missing index; anything else (named, non-enumerable or symbol keys) is extra.
  for (let i = 0; i < arr.length; i++) {
    if (!Object.hasOwn(arr, i)) throw new CanonicalJsonError('sparse_array');
  }
  const own = Reflect.ownKeys(arr);
  if (own.length !== arr.length + 1 || !own.includes('length')) {
    throw new CanonicalJsonError('unsupported_type');
  }
  const parts: string[] = [];
  for (let i = 0; i < arr.length; i++) {
    parts.push(serializeValue(dataValue(arr, String(i)), depth + 1, ancestors));
  }
  return '[' + parts.join(',') + ']';
}

function serializeObject(obj: object, depth: number, ancestors: Set<object>): string {
  const entries = new Map<string, unknown>();
  for (const key of Reflect.ownKeys(obj)) {
    if (typeof key === 'symbol') throw new CanonicalJsonError('unsupported_type');
    const value = dataValue(obj, key);
    if (hasLoneSurrogate(key)) throw new CanonicalJsonError('lone_surrogate');
    const normalized = key.normalize('NFC');
    if (entries.has(normalized)) throw new CanonicalJsonError('duplicate_key');
    entries.set(normalized, value);
  }
  // RFC 8785 3.2.3: ascending UTF-16 code-unit order of the raw (unescaped) names.
  const keys = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const parts = keys.map(
    (k) => quoteNormalized(k) + ':' + serializeValue(entries.get(k), depth + 1, ancestors),
  );
  return '{' + parts.join(',') + '}';
}

function serializeValue(value: unknown, depth: number, ancestors: Set<object>): string {
  switch (typeof value) {
    case 'string':
      return quote(value);
    case 'number':
      return serializeNumber(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'undefined':
      throw new CanonicalJsonError('undefined_value');
    case 'object':
      break;
    default:
      throw new CanonicalJsonError('unsupported_type'); // bigint, symbol, function
  }
  if (value === null) return 'null';
  if (depth > MAX_DEPTH) throw new CanonicalJsonError('max_depth_exceeded');
  if (ancestors.has(value)) throw new CanonicalJsonError('cycle');
  const proto: unknown = Object.getPrototypeOf(value);
  const isArray = Array.isArray(value) && proto === Array.prototype;
  if (!isArray && proto !== Object.prototype && proto !== null) {
    throw new CanonicalJsonError('unsupported_type'); // Date, Map, Set, class instances, ...
  }
  if (Array.isArray(value) !== isArray) throw new CanonicalJsonError('unsupported_type');
  ancestors.add(value);
  try {
    return isArray
      ? serializeArray(value as unknown[], depth, ancestors)
      : serializeObject(value, depth, ancestors);
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Returns the canonical JSON text of `value`. The result is the exact string that is stored,
 * hashed (as UTF-8) and shown for verification (R-8.2 AC6). Throws CanonicalJsonError.
 */
export function canonicalize(value: unknown): string {
  return serializeValue(value, 1, new Set());
}
