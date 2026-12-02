import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createAttributes } from '../model/serialize';
import { MAX_ATTRIBUTES_BYTES, MAX_CELL_CHARS, MAX_KEY_CHARS } from './limits';
import {
  assignRelationshipKeys,
  attributesSizeBytes,
  attributesTooLarge,
  buildAttributes,
  keyTooLong,
  normalizeAttributeKey,
  normalizeId,
  normalizeText,
  normalizeType,
  relationshipKey,
} from './normalize';

describe('normalizeId', () => {
  it('gives identical output for NFC and NFD input', () => {
    expect(normalizeId('Caf\u00e9')).toBe(normalizeId('Cafe\u0301'));
    expect(normalizeId('Cafe\u0301')).toBe('Caf\u00e9');
  });

  it('strips bidi and control characters', () => {
    expect(normalizeId('a\u202Eb\u2066c\u200Fd\u061Ce\u0000f\u0007g\u0085h')).toBe('abcdefgh');
  });

  it('collapses whitespace runs including tabs, NBSP and newlines', () => {
    expect(normalizeId('  a \t\u00a0 b\r\nc\n\nd  ')).toBe('a b c d');
  });

  it('preserves case', () => {
    expect(normalizeId('  AbC ')).toBe('AbC');
  });

  it('keeps ZWJ so emoji sequences survive', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(normalizeId(family)).toBe(family);
  });

  it('returns an empty string for blank input', () => {
    expect(normalizeId(' \t\n\u200E ')).toBe('');
  });

  it('does not leave a double space when a control character sits between spaces', () => {
    expect(normalizeId('a \u0000 b')).toBe('a b');
  });
});

describe('normalizeType', () => {
  it('matches case-insensitively and keeps the label', () => {
    const a = normalizeType('Raw  Material');
    const b = normalizeType('raw material');
    expect(a.type).toBe('raw_material');
    expect(b.type).toBe('raw_material');
    expect(a.typeLabel).toBe('Raw Material');
    expect(b.typeLabel).toBe('raw material');
    expect(a.defaulted).toBe(false);
  });

  it('defaults blank types to unknown and flags it', () => {
    expect(normalizeType('  \t')).toEqual({
      type: 'unknown',
      typeLabel: 'unknown',
      defaulted: true,
    });
    expect(normalizeType('').defaulted).toBe(true);
  });

  it('treats NFC and NFD labels alike', () => {
    expect(normalizeType('Caf\u00e9').type).toBe(normalizeType('Cafe\u0301').type);
  });
});

describe('normalizeText', () => {
  it('trims, applies NFC and strips controls but keeps inner tabs and newlines', () => {
    expect(normalizeText('  a\tb\nc\u0000\u202E d \n').value).toBe('a\tb\nc d');
    expect(normalizeText('Cafe\u0301').value).toBe('Caf\u00e9');
  });

  it('converts CRLF and CR to LF', () => {
    expect(normalizeText('a\r\nb\rc').value).toBe('a\nb\nc');
  });

  it('does not collapse internal spaces', () => {
    expect(normalizeText('a   b').value).toBe('a   b');
  });

  it('truncates at the boundary: 999, 1000 ok, 1001 cut', () => {
    expect(normalizeText('x'.repeat(MAX_CELL_CHARS - 1))).toEqual({
      value: 'x'.repeat(999),
      truncated: false,
    });
    expect(normalizeText('x'.repeat(MAX_CELL_CHARS)).truncated).toBe(false);
    const cut = normalizeText('x'.repeat(MAX_CELL_CHARS + 1));
    expect(cut.truncated).toBe(true);
    expect(cut.value).toBe('x'.repeat(MAX_CELL_CHARS));
  });

  it('never splits a surrogate pair at the boundary', () => {
    const input = 'x'.repeat(MAX_CELL_CHARS - 1) + '\u{1F600}\u{1F600}';
    const out = normalizeText(input);
    expect(out.truncated).toBe(true);
    expect(Array.from(out.value)).toHaveLength(MAX_CELL_CHARS);
    expect(out.value.endsWith('\u{1F600}')).toBe(true);
    // A pair exactly at the limit is kept whole.
    expect(normalizeText('x'.repeat(MAX_CELL_CHARS - 1) + '\u{1F600}').truncated).toBe(false);
  });

  it('counts code points, not UTF-16 units', () => {
    expect(normalizeText('\u{1F600}'.repeat(MAX_CELL_CHARS)).truncated).toBe(false);
  });

  it('returns an empty value for blank input', () => {
    expect(normalizeText('  \n ')).toEqual({ value: '', truncated: false });
  });
});

describe('key and attribute limits', () => {
  it('flags keys over 200 characters', () => {
    expect(MAX_KEY_CHARS).toBe(200);
    expect(keyTooLong('k'.repeat(200))).toBe(false);
    expect(keyTooLong('k'.repeat(201))).toBe(true);
  });

  it('never truncates keys', () => {
    const long = 'k'.repeat(300);
    expect(normalizeId(long)).toBe(long);
  });

  it('accepts an attribute map of exactly 8192 bytes and flags 8193', () => {
    // Stored object form {"k":"v"} has 7 bytes of overhead around v.
    const overhead = attributesSizeBytes(createAttributes({ k: '' }));
    const exact = createAttributes({ k: 'v'.repeat(MAX_ATTRIBUTES_BYTES - overhead) });
    expect(attributesSizeBytes(exact)).toBe(MAX_ATTRIBUTES_BYTES);
    expect(attributesTooLarge(exact)).toBe(false);
    const over = createAttributes({ k: 'v'.repeat(MAX_ATTRIBUTES_BYTES - overhead + 1) });
    expect(attributesSizeBytes(over)).toBe(MAX_ATTRIBUTES_BYTES + 1);
    expect(attributesTooLarge(over)).toBe(true);
  });

  it('measures the object form JSON.stringify produces for the sorted object', () => {
    const attrs = createAttributes([
      ['b', '\u00e9"'],
      ['a', '2'],
    ]);
    expect(attributesSizeBytes(attrs)).toBe(
      new TextEncoder().encode('{"a":"2","b":"\u00e9\\""}').length,
    );
  });

  it('counts multi-byte characters in bytes', () => {
    const one = attributesSizeBytes(createAttributes({ k: 'a' }));
    expect(attributesSizeBytes(createAttributes({ k: '\u00e9' }))).toBe(one + 1);
    expect(attributesSizeBytes(createAttributes({ k: '\u20ac' }))).toBe(one + 2);
    expect(attributesSizeBytes(createAttributes({ k: '\u{1F600}' }))).toBe(one + 3);
  });

  it('measures the same size regardless of insertion order', () => {
    expect(
      attributesSizeBytes(
        createAttributes([
          ['b', '1'],
          ['a', '2'],
        ]),
      ),
    ).toBe(
      attributesSizeBytes(
        createAttributes([
          ['a', '2'],
          ['b', '1'],
        ]),
      ),
    );
  });
});

describe('buildAttributes', () => {
  it('keeps __proto__, constructor and prototype as own data properties', () => {
    const { attributes } = buildAttributes([
      ['__proto__', 'p'],
      ['constructor', 'c'],
      ['prototype', 'x'],
    ]);
    expect(Object.getPrototypeOf(attributes)).toBeNull();
    expect(Object.keys(attributes).sort()).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(Object.prototype.hasOwnProperty.call(attributes, '__proto__')).toBe(true);
    expect(attributes.__proto__).toBe('p');
    expect(({} as Record<string, unknown>).p).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it('normalizes keys and values and reports truncated keys', () => {
    const { attributes, truncatedKeys } = buildAttributes([
      ['  Cost \t Level ', ' high '],
      ['long', 'y'.repeat(MAX_CELL_CHARS + 5)],
    ]);
    expect(attributes['Cost Level']).toBe('high');
    expect(attributes.long).toHaveLength(MAX_CELL_CHARS);
    expect(truncatedKeys).toEqual(['long']);
  });

  it('reports keys that collide after normalization and keeps the later value', () => {
    const { attributes, collidedKeys } = buildAttributes([
      ['a', '1'],
      [' a ', '2'],
      ['a\u202E', '3'],
      ['b', '4'],
    ]);
    expect(collidedKeys).toEqual(['a']);
    expect(attributes.a).toBe('3');
  });

  it('reports keys that normalize to empty', () => {
    expect(buildAttributes([[' \u202E\u0001 ', 'x']]).hasEmptyKey).toBe(true);
    expect(buildAttributes([['k', 'x']]).hasEmptyKey).toBe(false);
    expect(buildAttributes([['k', 'x']]).collidedKeys).toEqual([]);
  });

  it('normalizeAttributeKey behaves like normalizeId', () => {
    expect(normalizeAttributeKey(' A\u202E  b ')).toBe('A b');
  });
});

describe('relationship keys', () => {
  it('formats exactly as rel:<source>|<type>|<destination>|<n>', () => {
    expect(relationshipKey('a', 'supplies', 'b', 1)).toBe('rel:a|supplies|b|1');
  });

  it('numbers repeated triples in file order starting at 1', () => {
    const keys = assignRelationshipKeys([
      { source: 'a', type: 't', destination: 'b' },
      { source: 'a', type: 't', destination: 'c' },
      { source: 'a', type: 't', destination: 'b' },
      { source: 'b', type: 't', destination: 'a' },
      { source: 'a', type: 't', destination: 'b' },
    ]);
    expect(keys).toEqual([
      'rel:a|t|b|1',
      'rel:a|t|c|1',
      'rel:a|t|b|2',
      'rel:b|t|a|1',
      'rel:a|t|b|3',
    ]);
  });

  it('does not confuse triples whose parts contain the separator', () => {
    const keys = assignRelationshipKeys([
      { source: 'a|t', type: 'x', destination: 'b' },
      { source: 'a', type: 't|x', destination: 'b' },
    ]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(['rel:a|t|x|b|1', 'rel:a|t|x|b|2']);
  });

  it('returns an empty list for no input', () => {
    expect(assignRelationshipKeys([])).toEqual([]);
  });
});

describe('determinism and idempotence', () => {
  const anyString = fc.string({ unit: 'binary', maxLength: 60 });

  it('normalizeId is idempotent', () => {
    fc.assert(
      fc.property(anyString, (s) => {
        const once = normalizeId(s);
        expect(normalizeId(once)).toBe(once);
      }),
    );
  });

  it('normalizeText is idempotent and deterministic', () => {
    fc.assert(
      fc.property(anyString, (s) => {
        const once = normalizeText(s).value;
        expect(normalizeText(once).value).toBe(once);
        expect(normalizeText(once).truncated).toBe(false);
        expect(normalizeText(s)).toEqual(normalizeText(s));
      }),
    );
  });

  it('normalizeText stays idempotent under a small limit', () => {
    fc.assert(
      fc.property(anyString, (s) => {
        const once = normalizeText(s, 5).value;
        expect(normalizeText(once, 5).value).toBe(once);
      }),
    );
  });

  it('normalizeType is idempotent on its label and slug', () => {
    fc.assert(
      fc.property(anyString, (s) => {
        const a = normalizeType(s);
        expect(normalizeType(a.typeLabel).type).toBe(a.type);
        expect(normalizeType(a.type).type).toBe(a.type);
      }),
    );
  });

  it('NFC and NFD give the same result for any string', () => {
    fc.assert(
      fc.property(anyString, (s) => {
        expect(normalizeId(s.normalize('NFD'))).toBe(normalizeId(s.normalize('NFC')));
        expect(normalizeText(s.normalize('NFD')).value).toBe(
          normalizeText(s.normalize('NFC')).value,
        );
      }),
    );
  });
});
