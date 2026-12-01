import { describe, expect, it } from 'vitest';
import { cloneDeep, deepEqual, deepFreeze, frozenCopy } from './immutable';

describe('cloneDeep', () => {
  it('copies nested arrays and objects', () => {
    const src = { a: [1, { b: 2 }], c: 'x', d: null };
    const copy = cloneDeep(src);
    expect(copy).toEqual(src);
    expect(copy).not.toBe(src);
    expect(copy.a).not.toBe(src.a);
    expect(copy.a[1]).not.toBe(src.a[1]);
  });

  it('preserves null prototypes', () => {
    const attrs = Object.assign(Object.create(null) as Record<string, string>, { k: 'v' });
    const copy = cloneDeep({ attrs });
    expect(Object.getPrototypeOf(copy.attrs)).toBeNull();
    expect(copy.attrs.k).toBe('v');
    expect(copy.attrs).not.toBe(attrs);
  });

  it('keeps an own "__proto__" key as data without changing the prototype', () => {
    const src = JSON.parse('{"attrs":{"__proto__":{"polluted":"yes"},"k":"v"}}') as {
      attrs: Record<string, unknown>;
    };
    const copy = cloneDeep(src);
    expect(Object.getPrototypeOf(copy.attrs)).toBe(Object.prototype);
    expect(Object.keys(copy.attrs)).toEqual(['__proto__', 'k']);
    expect(Object.getOwnPropertyDescriptor(copy.attrs, '__proto__')?.value).toEqual({
      polluted: 'yes',
    });
    expect((copy.attrs as { polluted?: string }).polluted).toBeUndefined();
    expect(deepEqual(copy, src)).toBe(true);
    expect(Object.isFrozen(frozenCopy(src).attrs)).toBe(true);
  });

  it('returns primitives unchanged', () => {
    expect(cloneDeep(5)).toBe(5);
    expect(cloneDeep('s')).toBe('s');
  });
});

describe('deepFreeze and frozenCopy', () => {
  it('freezes deeply', () => {
    const v = deepFreeze({ a: [{ b: 1 }] });
    expect(Object.isFrozen(v)).toBe(true);
    expect(Object.isFrozen(v.a)).toBe(true);
    expect(Object.isFrozen(v.a[0])).toBe(true);
  });

  it('frozenCopy leaves the source untouched', () => {
    const src = { a: [1] };
    const copy = frozenCopy(src);
    expect(Object.isFrozen(copy)).toBe(true);
    expect(Object.isFrozen(src)).toBe(false);
    expect(copy).toEqual(src);
  });
});

describe('deepEqual', () => {
  it('compares structurally', () => {
    expect(deepEqual({ a: [1, 2] }, { a: [1, 2] })).toBe(true);
    expect(deepEqual({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(deepEqual([1], [1, 2])).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
    expect(deepEqual({ a: 1 }, [1])).toBe(false);
  });

  it('ignores prototypes and undefined-valued keys', () => {
    const nullProto = Object.assign(Object.create(null) as Record<string, string>, { k: 'v' });
    expect(deepEqual(nullProto, { k: 'v' })).toBe(true);
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });
});
