/** Deep clone, deep freeze and structural equality for plain data (primitives, arrays, objects). */

export function cloneDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return (value as unknown[]).map((v) => cloneDeep(v)) as T;
  }
  if (typeof value === 'object' && value !== null) {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> =
      Object.getPrototypeOf(source) === null
        ? (Object.create(null) as Record<string, unknown>)
        : {};
    for (const key of Object.keys(source)) {
      // defineProperty keeps an own "__proto__" key as data instead of setting the prototype.
      Object.defineProperty(out, key, {
        value: cloneDeep(source[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return out as T;
  }
  return value;
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

export function frozenCopy<T>(value: T): T {
  return deepFreeze(cloneDeep(value));
}

/** Structural equality. Ignores prototypes and treats a missing key like an `undefined` value. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    const x = a as Record<string, unknown>;
    const y = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    for (const k of keys) if (!deepEqual(x[k], y[k])) return false;
    return true;
  }
  return false;
}
