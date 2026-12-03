import { describe, expect, it } from 'vitest';
import { parseJsonSafely } from './safeJson';

describe('parseJsonSafely', () => {
  it('parses ordinary JSON', () => {
    expect(parseJsonSafely('{"a":[1,{"b":"c"}]}')).toEqual({
      ok: true,
      value: { a: [1, { b: 'c' }] },
    });
  });

  it('rejects invalid JSON', () => {
    expect(parseJsonSafely('{oops')).toEqual({ ok: false, reason: 'invalid_json' });
  });

  it.each(['{"__proto__":{"x":1}}', '{"a":{"b":[{"__proto__":1}]}}'])(
    'rejects a __proto__ key anywhere (%s)',
    (text) => {
      expect(parseJsonSafely(text)).toEqual({ ok: false, reason: 'forbidden_key' });
    },
  );

  it('does not pollute Object.prototype', () => {
    parseJsonSafely('{"__proto__":{"polluted":true}}');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('accepts constructor and prototype as plain keys', () => {
    expect(parseJsonSafely('{"constructor":1,"prototype":2}').ok).toBe(true);
  });

  it('caps nesting depth without overflowing the stack', () => {
    const deep = '['.repeat(5000) + ']'.repeat(5000);
    const r = parseJsonSafely(deep);
    expect(r.ok).toBe(false);
    expect(parseJsonSafely('['.repeat(65) + ']'.repeat(65), 64).ok).toBe(false);
    expect(parseJsonSafely('['.repeat(64) + ']'.repeat(64), 64).ok).toBe(true);
  });
});
