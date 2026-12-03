import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalize,
  CanonicalJsonError,
  MAX_DEPTH,
  type CanonicalJsonErrorCode,
} from './canonicalJson';

function code(fn: () => unknown): CanonicalJsonErrorCode {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CanonicalJsonError);
    return (e as CanonicalJsonError).code;
  }
  throw new Error('expected a throw');
}

const nullProto = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.assign(Object.create(null) as Record<string, unknown>, o);

describe('canonicalize basics', () => {
  it('serializes primitives', () => {
    expect(canonicalize(null)).toBe('null');
    expect(canonicalize(true)).toBe('true');
    expect(canonicalize(false)).toBe('false');
    expect(canonicalize(0)).toBe('0');
    expect(canonicalize(-17)).toBe('-17');
    expect(canonicalize('a')).toBe('"a"');
  });

  it('serializes empty containers', () => {
    expect(canonicalize({})).toBe('{}');
    expect(canonicalize([])).toBe('[]');
    expect(canonicalize({ a: {}, b: [] })).toBe('{"a":{},"b":[]}');
  });

  it('sorts nested objects, keeps array order, emits no whitespace', () => {
    expect(
      canonicalize({ b: [3, 1, 2, { z: 1, a: [{ y: 0, x: 1 }] }], a: { d: null, c: true } }),
    ).toBe('{"a":{"c":true,"d":null},"b":[3,1,2,{"a":[{"x":1,"y":0}],"z":1}]}');
  });

  it('gives identical output for identical logical objects, repeatedly', () => {
    const make = () => ({ k: [1, { b: 'x', a: 'y' }], j: 'é' });
    const first = canonicalize(make());
    for (let i = 0; i < 50; i++) expect(canonicalize(make())).toBe(first);
  });

  it('does not mutate its input', () => {
    const input = { b: 1, a: [2, { d: 1, c: 2 }] };
    const copy = structuredClone(input);
    canonicalize(input);
    expect(input).toEqual(copy);
    expect(Object.keys(input)).toEqual(['b', 'a']);
  });

  it('accepts shared (non-cyclic) references', () => {
    const shared = { a: 1 };
    expect(canonicalize({ x: shared, y: [shared] })).toBe('{"x":{"a":1},"y":[{"a":1}]}');
  });

  it('matches JSON.stringify for sorted ASCII input (cross-check only)', () => {
    const v = { a: [1, 'two', null, true], b: { c: 'd\n"\\' }, e: -5 };
    expect(canonicalize(v)).toBe(JSON.stringify(v));
  });
});

describe('key order property', () => {
  const jsonValue: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
    leaf: fc.oneof(
      fc.constant(null),
      fc.boolean(),
      fc.integer({ min: -1000000, max: 1000000 }),
      fc.string({ unit: 'binary' }).filter((s) => s === s.toWellFormed()),
    ),
    value: fc.oneof(
      { depthSize: 'small', maxDepth: 4 },
      tie('leaf'),
      fc.array(tie('value'), { maxLength: 4 }),
      fc.dictionary(fc.string({ maxLength: 4 }), tie('value'), { maxKeys: 5 }),
    ),
  })).value;

  function shuffle(v: unknown, seed: number[]): unknown {
    if (Array.isArray(v)) return v.map((x) => shuffle(x, seed));
    if (typeof v === 'object' && v !== null) {
      const entries = Object.entries(v as Record<string, unknown>).map(
        ([k, x]) => [k, shuffle(x, seed)] as const,
      );
      const order = entries.map((_, i) => ({ i, r: seed[i % seed.length] ?? 0 }));
      order.sort((a, b) => a.r - b.r || a.i - b.i);
      const out = nullProto({});
      for (const { i } of order) {
        const e = entries[i];
        if (e)
          Object.defineProperty(out, e[0], {
            value: e[1],
            enumerable: true,
            writable: true,
            configurable: true,
          });
      }
      return out;
    }
    return v;
  }

  it('insertion order never changes the output', () => {
    fc.assert(
      fc.property(jsonValue, fc.array(fc.nat(100), { minLength: 1, maxLength: 8 }), (v, seed) => {
        expect(canonicalize(shuffle(v, seed))).toBe(canonicalize(v));
      }),
      { numRuns: 300 },
    );
  });

  it('output parses back to an equal value', () => {
    fc.assert(
      fc.property(jsonValue, (v) => {
        const text = canonicalize(v);
        expect(canonicalize(JSON.parse(text))).toBe(text);
      }),
      { numRuns: 200 },
    );
  });

  it('changing any leaf changes the output', () => {
    fc.assert(
      fc.property(jsonValue, fc.integer({ min: 2000000, max: 3000000 }), (v, n) => {
        expect(canonicalize({ data: v, n })).not.toBe(canonicalize({ data: v, n: n + 1 }));
        expect(canonicalize({ data: v })).not.toBe(canonicalize({ data: [v] }));
      }),
      { numRuns: 100 },
    );
  });
});

describe('Unicode', () => {
  const NFC = '\u00e9';
  const NFD = 'e\u0301';

  it('NFC and NFD strings give identical output', () => {
    expect(canonicalize(NFD)).toBe(canonicalize(NFC));
    expect(canonicalize({ v: [NFD] })).toBe('{"v":["\u00e9"]}');
  });

  it('NFC and NFD keys give identical output', () => {
    expect(canonicalize({ [NFD]: 1 })).toBe(canonicalize({ [NFC]: 1 }));
    expect(canonicalize({ [NFD]: 1 })).toBe('{"\u00e9":1}');
  });

  it('sorts keys after normalization', () => {
    // NFD "e\u0301" would sort before "f" and NFC "\u00e9" after it only if sorted un-normalized.
    expect(canonicalize({ f: 1, [NFD]: 2 })).toBe('{"f":1,"\u00e9":2}');
  });

  it('throws on keys that collide after NFC', () => {
    expect(code(() => canonicalize({ [NFC]: 1, [NFD]: 2 }))).toBe('duplicate_key');
  });

  it('keeps emoji and astral characters as is', () => {
    expect(canonicalize('\u{1F600}')).toBe('"\u{1F600}"');
    expect(canonicalize({ '\u{1F600}': '\u{10FFFF}' })).toBe('{"\u{1F600}":"\u{10FFFF}"}');
  });

  it('does not escape "/", DEL or non-ASCII', () => {
    expect(canonicalize('/\u007f\u0080\u2028')).toBe('"/\u007f\u0080\u2028"');
  });

  it('escapes control characters per RFC 8785 3.2.2.2', () => {
    expect(canonicalize('\b\t\n\f\r')).toBe('"\\b\\t\\n\\f\\r"');
    expect(canonicalize('\u0000\u0001\u000b\u000f\u001f')).toBe(
      '"\\u0000\\u0001\\u000b\\u000f\\u001f"',
    );
    expect(canonicalize('"\\')).toBe('"\\"\\\\"');
    expect(canonicalize({ 'a\nb': 1 })).toBe('{"a\\nb":1}');
  });

  it('rejects lone surrogates in strings and keys', () => {
    expect(code(() => canonicalize('\ud800'))).toBe('lone_surrogate');
    expect(code(() => canonicalize('a\udc00b'))).toBe('lone_surrogate');
    expect(code(() => canonicalize('\ud83d'))).toBe('lone_surrogate');
    expect(code(() => canonicalize('\ude00\ud83d'))).toBe('lone_surrogate');
    expect(code(() => canonicalize({ '\ud800': 1 }))).toBe('lone_surrogate');
  });
});

describe('integers', () => {
  it('accepts the safe range limits', () => {
    expect(canonicalize(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
    expect(canonicalize(Number.MIN_SAFE_INTEGER)).toBe('-9007199254740991');
    expect(canonicalize(1700000000)).toBe('1700000000');
  });

  it.each([
    ['NaN', NaN, 'non_finite_number'],
    ['Infinity', Infinity, 'non_finite_number'],
    ['-Infinity', -Infinity, 'non_finite_number'],
    ['1.5', 1.5, 'non_integer_number'],
    ['1e-7', 1e-7, 'non_integer_number'],
    ['2^53', 2 ** 53, 'unsafe_integer'],
    ['-(2^53)', -(2 ** 53), 'unsafe_integer'],
    ['1e21', 1e21, 'unsafe_integer'],
    ['-0', -0, 'negative_zero'],
  ] as const)('rejects %s', (_n, value, expected) => {
    expect(code(() => canonicalize(value))).toBe(expected);
    expect(code(() => canonicalize({ a: [value] }))).toBe(expected);
  });
});

describe('rejected types', () => {
  class Point {
    x = 1;
  }
  const cases: [string, unknown, CanonicalJsonErrorCode][] = [
    ['undefined', undefined, 'undefined_value'],
    ['bigint', 1n, 'unsupported_type'],
    ['symbol', Symbol('s'), 'unsupported_type'],
    ['function', () => 1, 'unsupported_type'],
    ['Date', new Date(0), 'unsupported_type'],
    ['Map', new Map(), 'unsupported_type'],
    ['Set', new Set(), 'unsupported_type'],
    ['class instance', new Point(), 'unsupported_type'],
    ['boxed string', Object('s'), 'unsupported_type'],
    ['typed array', new Uint8Array(1), 'unsupported_type'],
    ['RegExp', /a/, 'unsupported_type'],
  ];
  it.each(cases)('rejects %s, top level, in objects and in arrays', (_n, value, expected) => {
    expect(code(() => canonicalize(value))).toBe(expected);
    expect(code(() => canonicalize({ k: value }))).toBe(expected);
    expect(code(() => canonicalize([value]))).toBe(expected);
  });

  it('rejects undefined in an object even when the key is "present"', () => {
    expect(code(() => canonicalize({ a: 1, b: undefined }))).toBe('undefined_value');
  });

  it('rejects non-enumerable and symbol-keyed extra array properties', () => {
    const hidden: unknown[] = [1];
    Object.defineProperty(hidden, 'x', { value: 1, enumerable: false });
    expect(code(() => canonicalize(hidden))).toBe('unsupported_type');
    const sym: unknown[] = [1];
    Object.defineProperty(sym, Symbol('s'), { value: 1, enumerable: false });
    expect(code(() => canonicalize(sym))).toBe('unsupported_type');
    const symEnum: unknown[] = [1];
    (symEnum as unknown as Record<symbol, number>)[Symbol('t')] = 1;
    expect(code(() => canonicalize(symEnum))).toBe('unsupported_type');
  });

  it('rejects sparse arrays', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(code(() => canonicalize([1, , 3]))).toBe('sparse_array');
    expect(code(() => canonicalize(new Array(3)))).toBe('sparse_array');
  });

  it('rejects arrays with extra named properties and array subclasses', () => {
    const a = [1] as unknown[] & { extra?: number };
    a.extra = 1;
    expect(code(() => canonicalize(a))).toBe('unsupported_type');
    class A extends Array {}
    expect(code(() => canonicalize(new A()))).toBe('unsupported_type');
  });

  it('rejects accessors, symbol keys and non-enumerable properties', () => {
    let calls = 0;
    const getter = {
      get a() {
        calls++;
        return 1;
      },
    };
    expect(code(() => canonicalize(getter))).toBe('unsupported_type');
    expect(calls).toBe(0);
    expect(code(() => canonicalize({ [Symbol('k')]: 1 }))).toBe('unsupported_type');
    expect(code(() => canonicalize(Object.defineProperty({}, 'h', { value: 1 })))).toBe(
      'unsupported_type',
    );
  });

  it('detects cycles', () => {
    const o: Record<string, unknown> = { a: 1 };
    o.self = o;
    expect(code(() => canonicalize(o))).toBe('cycle');
    const arr: unknown[] = [];
    arr.push({ arr });
    expect(code(() => canonicalize(arr))).toBe('cycle');
  });

  it('error messages never echo values or keys', () => {
    const secret = 'user-secret-key-123';
    for (const v of [
      { [secret]: undefined },
      { [secret]: 1.5 },
      { [secret]: 'a\ud800' },
      { [secret]: 1n },
    ]) {
      try {
        canonicalize(v);
        throw new Error('expected a throw');
      } catch (e) {
        expect((e as Error).message).not.toContain(secret);
        expect((e as Error).message).not.toContain('1.5');
      }
    }
  });
});

describe('objects, prototypes and depth', () => {
  it('accepts null-prototype objects and plain objects alike', () => {
    expect(canonicalize({ attrs: nullProto({ b: 'x', a: 'y' }) })).toBe(
      '{"attrs":{"a":"y","b":"x"}}',
    );
    expect(canonicalize(nullProto({ a: 1 }))).toBe(canonicalize({ a: 1 }));
  });

  it('treats __proto__ as a data key', () => {
    const parsed = JSON.parse('{"__proto__":{"polluted":1},"a":2}') as unknown;
    expect(canonicalize(parsed)).toBe('{"__proto__":{"polluted":1},"a":2}');
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
    expect(canonicalize(JSON.parse('{"__proto__":"x"}'))).toBe('{"__proto__":"x"}');
  });

  it('treats constructor and prototype keys as data', () => {
    expect(canonicalize({ constructor: 1, prototype: 2, toString: 3 })).toBe(
      '{"constructor":1,"prototype":2,"toString":3}',
    );
  });

  function nest(depth: number): unknown {
    let v: unknown = 1;
    for (let i = 0; i < depth; i++) v = [v];
    return v;
  }

  it('accepts nesting up to MAX_DEPTH and rejects beyond it', () => {
    expect(MAX_DEPTH).toBe(64);
    expect(canonicalize(nest(MAX_DEPTH))).toBe('['.repeat(MAX_DEPTH) + '1' + ']'.repeat(MAX_DEPTH));
    expect(code(() => canonicalize(nest(MAX_DEPTH + 1)))).toBe('max_depth_exceeded');
    expect(code(() => canonicalize(nest(100000)))).toBe('max_depth_exceeded');
  });

  it('handles a wide object', () => {
    const o: Record<string, number> = {};
    for (let i = 0; i < 5000; i++) o['k' + String(i)] = i;
    const text = canonicalize(o);
    expect(text.startsWith('{"k0":0,"k1":1,"k10":10,')).toBe(true);
    expect(Object.keys(JSON.parse(text) as object)).toHaveLength(5000);
  });
});

describe('known-answer vectors', () => {
  it('RFC 8785 3.2.2/3.2.3 sample without the float-containing "numbers" member', () => {
    // The RFC input is {"numbers":[...floats...],"string":"\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/","literals":[null,true,false]}.
    // "numbers" holds floats (outside the subset) and is skipped. The expected text is the RFC's.
    const input = {
      string: '\u20ac$\u000F\u000aA\'\u0042\u0022\u005c\\"/',
      literals: [null, true, false],
    };
    expect(canonicalize(input)).toBe(
      '{"literals":[null,true,false],"string":"\u20ac$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
    );
    // RFC 8785 3.2.4 hex for the string member's bytes: 22 e2 82 ac 24 5c 75 30 30 30 66 ...
    const bytes = new TextEncoder().encode(canonicalize(input));
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    expect(hex).toBe(
      '7b 22 6c 69 74 65 72 61 6c 73 22 3a 5b 6e 75 6c 6c 2c 74 72 75 65 2c 66 61 6c 73 65 5d 2c ' +
        '22 73 74 72 69 6e 67 22 3a 22 e2 82 ac 24 5c 75 30 30 30 66 5c 6e 41 27 42 5c 22 5c 5c ' +
        '5c 5c 5c 22 2f 22 7d',
    );
  });

  it('RFC 8785 3.2.3 property sorting vector (UTF-16 code unit order)', () => {
    // U+FB33 (Hebrew letter dalet with dagesh) is a composition exclusion: NFC rewrites it to
    // U+05D3 U+05BC, which changes its sort position. R-8.2 requires NFC, so the RFC's
    // expected order only applies to that key after normalization. See the next test.
    const input = JSON.parse(
      '{"\\u20ac":"Euro Sign","\\r":"Carriage Return",' +
        '"1":"One","\\ud83d\\ude00":"Emoji: Grinning Face","\\u0080":"Control",' +
        '"\\u00f6":"Latin Small Letter O With Diaeresis"}',
    ) as unknown;
    const text = canonicalize(input);
    expect(text).toBe(
      '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis",' +
        '"\u20ac":"Euro Sign","\u{1F600}":"Emoji: Grinning Face"}',
    );
    // RFC expected value order, without the U+FB33 member (read from the text, because a
    // parsed JS object would move the integer-like key "1" first).
    const values = [...text.matchAll(/:"([^"]*)"/g)].map((m) => m[1]);
    expect(values).toEqual([
      'Carriage Return',
      'One',
      'Control',
      'Latin Small Letter O With Diaeresis',
      'Euro Sign',
      'Emoji: Grinning Face',
    ]);
  });

  it('RFC 8785 U+FB33 member: NFC (R-8.2) moves it to U+05D3 U+05BC, ahead of U+20AC', () => {
    expect(canonicalize({ '\u20ac': 1, '\ufb33': 2 })).toBe('{"\u05d3\u05bc":2,"\u20ac":1}');
    expect(canonicalize({ '\u20ac': 1, '\u{1F600}': 3, '\ufb33': 2 })).toBe(
      '{"\u05d3\u05bc":2,"\u20ac":1,"\u{1F600}":3}',
    );
  });

  it('RFC 8785 3.2.3 "" < "a" < "aa" < "ab"', () => {
    expect(canonicalize({ ab: 4, '': 1, aa: 3, a: 2 })).toBe('{"":1,"a":2,"aa":3,"ab":4}');
  });

  it('UTF-16 order differs from code point order for astral vs high BMP keys', () => {
    // U+1F600 is D83D DE00 (sorts before U+FF21); code point order would put it after.
    expect(canonicalize({ '\uff21': 1, '\u{1F600}': 2 })).toBe('{"\u{1F600}":2,"\uff21":1}');
  });

  it('fixed bytes for a small payload', () => {
    const bytes = new TextEncoder().encode(canonicalize({ b: 'é', a: 1 }));
    expect([...bytes]).toEqual([
      0x7b, 0x22, 0x61, 0x22, 0x3a, 0x31, 0x2c, 0x22, 0x62, 0x22, 0x3a, 0x22, 0xc3, 0xa9, 0x22,
      0x7d,
    ]);
  });
});
