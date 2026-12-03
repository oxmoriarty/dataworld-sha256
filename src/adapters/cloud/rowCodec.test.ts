import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pgJsonbText } from '../../testing/fakeSupabase';
import { jsonbTextBytes, numericText, str, utf8Bytes } from './rowCodec';
import { DataIntegrityError, readSink, RowValidationError, writeSink } from './rowErrors';

const bytesOf = (s: string): number => new TextEncoder().encode(s).length;

const wellFormed = (s: string): string =>
  s
    .replaceAll('\u0000', '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');

const jsonArb: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  tree: fc.oneof(
    { maxDepth: 3 },
    fc.constant(null),
    fc.boolean(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.integer(),
    fc.string({ unit: 'binary', maxLength: 10 }).map(wellFormed),
    fc.array(tie('tree'), { maxLength: 3 }),
    fc.dictionary(fc.string({ unit: 'binary', maxLength: 6 }).map(wellFormed), tie('tree'), {
      maxKeys: 3,
    }),
  ),
})).tree;

describe('jsonbTextBytes', () => {
  it('equals the byte length of the independently built `jsonb::text` (property)', () => {
    fc.assert(
      fc.property(jsonArb, (v) => {
        expect(jsonbTextBytes(v)).toBe(bytesOf(pgJsonbText(v)));
      }),
      { numRuns: 500 },
    );
  });

  it('counts the separators and escapes that jsonb prints', () => {
    expect(jsonbTextBytes({})).toBe(2);
    expect(jsonbTextBytes([])).toBe(2);
    expect(jsonbTextBytes({ a: 'b' })).toBe(`{"a": "b"}`.length);
    expect(jsonbTextBytes({ a: 'b', c: 'd' })).toBe(`{"a": "b", "c": "d"}`.length);
    expect(jsonbTextBytes([1, 2])).toBe('[1, 2]'.length);
    expect(jsonbTextBytes('"\\\n\u0001')).toBe(bytesOf('"\\"\\\\\\n\\u0001"'));
    expect(jsonbTextBytes('é€😀')).toBe(2 + 2 + 3 + 4);
  });
});

describe('numericText', () => {
  it('prints plain decimal digits, as PostgreSQL numeric does', () => {
    expect(numericText(0)).toBe('0');
    expect(numericText(-12.5)).toBe('-12.5');
    expect(numericText(0.1)).toBe('0.1');
    expect(numericText(1e21)).toBe('1000000000000000000000');
    expect(numericText(1.5e21)).toBe('1500000000000000000000');
    expect(numericText(-1.2345e25)).toBe('-12345000000000000000000000');
    expect(numericText(1e-7)).toBe('0.0000001');
    expect(numericText(1.5e-7)).toBe('0.00000015');
    expect(numericText(-2.5e-10)).toBe('-0.00000000025');
    expect(numericText(5e-324)).toBe(`0.${'0'.repeat(323)}5`);
    expect(numericText(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
  });

  it('parses back to the same number (property)', () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (n) => {
        expect(Number(numericText(n))).toBe(n + 0);
      }),
      { numRuns: 500 },
    );
  });
});

describe('text rules', () => {
  const w = writeSink('worlds');
  const r = readSink('worlds');

  it('counts code points and bytes', () => {
    expect(utf8Bytes('aé€😀')).toBe(1 + 2 + 3 + 4);
    expect(str(w, 'name', '😀'.repeat(3), 1, 3)).toBe('😀😀😀');
    expect(() => str(w, 'name', '😀'.repeat(4), 1, 3)).toThrow(RowValidationError);
    expect(() => str(r, 'name', '😀'.repeat(4), 1, 3)).toThrow(DataIntegrityError);
  });

  it('refuses NUL and lone surrogates in either direction, with fixed messages', () => {
    for (const bad of ['\u0000', 'a\u0000b', '\ud800', 'x\udfff', '\ud800\ud800']) {
      expect(() => str(w, 'name', bad, 0, 10)).toThrow('The data cannot be stored as submitted.');
      expect(() => str(r, 'name', bad, 0, 10)).toThrow('Stored data failed an integrity check.');
    }
    expect(str(w, 'name', '\ud83d\ude00', 1, 10)).toBe('😀');
  });
});
