import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { referenceKeccak256, referenceKeccak256OfText } from '../../testing/referenceKeccak';
import {
  KECCAK_ABC,
  KECCAK_EMPTY,
  SHA3_256_ABC,
  SHA3_256_EMPTY,
} from '../../testing/eventFixtures';
import {
  applyKeccak,
  bytesToHex,
  generateSalt,
  hashCanonicalJson,
  isHex32,
  SALT_BYTES,
  utf8Bytes,
} from './hash';

function fail(r: { ok: boolean; error?: { issues: readonly { field: string; issue: string }[] } }) {
  if (r.ok || !r.error) throw new Error('expected failure');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

describe('utf8Bytes', () => {
  it('encodes ASCII, two, three and four byte sequences', () => {
    expect([...utf8Bytes('aé€😀')]).toEqual([
      0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80,
    ]);
    expect(utf8Bytes('')).toHaveLength(0);
  });
});

describe('hashCanonicalJson (reference Keccak injected)', () => {
  it('matches the published Keccak-256 vectors', () => {
    expect(hashCanonicalJson('', referenceKeccak256)).toEqual({ ok: true, value: KECCAK_EMPTY });
    expect(hashCanonicalJson('abc', referenceKeccak256)).toEqual({ ok: true, value: KECCAK_ABC });
  });

  it('is not SHA3-256', () => {
    for (const bad of [SHA3_256_EMPTY, SHA3_256_ABC]) {
      expect(bad).not.toBe(KECCAK_EMPTY);
      expect(bad).not.toBe(KECCAK_ABC);
    }
    const r = hashCanonicalJson('abc', referenceKeccak256);
    expect(r.ok && r.value).not.toBe(SHA3_256_ABC);
  });

  it('hashes the UTF-8 bytes of non-ASCII text', () => {
    for (const text of ['café – naïve', '日本語', '😀 emoji', 'a\u0301']) {
      const r = hashCanonicalJson(text, referenceKeccak256);
      expect(r).toEqual({ ok: true, value: referenceKeccak256OfText(text) });
    }
  });

  it('hashes the exact text it is given (no normalization at this layer)', () => {
    const nfc = hashCanonicalJson('\u00e9', referenceKeccak256);
    const nfd = hashCanonicalJson('e\u0301', referenceKeccak256);
    expect(nfc.ok && nfd.ok && nfc.value !== nfd.value).toBe(true);
  });

  it('passes exactly the UTF-8 bytes to the injected function', () => {
    let seen: Uint8Array | undefined;
    hashCanonicalJson('héllo', (b) => {
      seen = b;
      return KECCAK_EMPTY;
    });
    expect(seen).toEqual(utf8Bytes('héllo'));
  });

  it('rejects a non-string input', () => {
    expect(fail(hashCanonicalJson(1 as unknown as string, referenceKeccak256))).toEqual([
      'canonicalJson:invalid',
    ]);
  });

  it('property: same text gives the same hash, different text a different hash', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.string({ unit: 'binary' }), (a, b) => {
        // Lone surrogates cannot occur in canonical text; skip them.
        fc.pre(a.isWellFormed() && b.isWellFormed());
        const ha = hashCanonicalJson(a, referenceKeccak256);
        expect(ha).toEqual(hashCanonicalJson(a, referenceKeccak256));
        if (a !== b) expect(ha).not.toEqual(hashCanonicalJson(b, referenceKeccak256));
      }),
    );
  });
});

describe('applyKeccak validates the injected function', () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const cases: [string, unknown][] = [
    ['uppercase hex', KECCAK_ABC.toUpperCase().replace('0X', '0x')],
    ['too short', '0x1234'],
    ['too long', `${KECCAK_ABC}00`],
    ['no prefix', KECCAK_ABC.slice(2)],
    ['non-hex digits', `0x${'g'.repeat(64)}`],
    ['a Uint8Array', new Uint8Array(32)],
    ['undefined', undefined],
    ['a number', 7],
  ];
  for (const [name, value] of cases) {
    it(`rejects ${name}`, () => {
      expect(fail(applyKeccak(() => value as string, bytes))).toEqual(['keccak256:invalid_output']);
    });
  }
  it('turns a throwing function into a typed error without leaking its message', () => {
    const r = applyKeccak(() => {
      throw new Error('secret detail');
    }, bytes);
    expect(fail(r)).toEqual(['keccak256:threw']);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
  it('accepts lower-case 0x + 64 hex', () => {
    expect(applyKeccak(() => KECCAK_ABC, bytes)).toEqual({ ok: true, value: KECCAK_ABC });
  });
});

describe('isHex32 and bytesToHex', () => {
  it('accepts only lower-case 0x + 64 hex', () => {
    expect(isHex32(`0x${'ab'.repeat(32)}`)).toBe(true);
    expect(isHex32(`0x${'AB'.repeat(32)}`)).toBe(false);
    expect(isHex32(`0x${'ab'.repeat(31)}`)).toBe(false);
    expect(isHex32(`0X${'ab'.repeat(32)}`)).toBe(false);
    expect(isHex32(5)).toBe(false);
  });
  it('encodes bytes as zero-padded lower-case hex', () => {
    expect(bytesToHex(new Uint8Array([0, 1, 15, 16, 255]))).toBe('0x00010f10ff');
    expect(bytesToHex(new Uint8Array(0))).toBe('0x');
  });
});

describe('generateSalt', () => {
  it('asks for exactly 32 bytes and returns lower-case 0x + 64 hex', () => {
    let asked = -1;
    const r = generateSalt((n) => {
      asked = n;
      return Uint8Array.from({ length: n }, (_, i) => 255 - i);
    });
    expect(asked).toBe(SALT_BYTES);
    expect(SALT_BYTES).toBe(32);
    expect(r).toEqual({
      ok: true,
      value: '0xfffefdfcfbfaf9f8f7f6f5f4f3f2f1f0efeeedecebeae9e8e7e6e5e4e3e2e1e0',
    });
  });
  it('rejects bad length, wrong type and a throwing source', () => {
    expect(fail(generateSalt(() => new Uint8Array(31)))).toEqual(['salt:invalid_length']);
    expect(fail(generateSalt(() => new Uint8Array(33)))).toEqual(['salt:invalid_length']);
    expect(fail(generateSalt(() => new Uint8Array(0)))).toEqual(['salt:invalid_length']);
    expect(fail(generateSalt(() => [1, 2, 3] as unknown as Uint8Array))).toEqual([
      'salt:invalid_length',
    ]);
    expect(
      fail(
        generateSalt(() => {
          throw new Error('x');
        }),
      ),
    ).toEqual(['salt:source_failed']);
  });
  it('property: output is always lower-case 0x + 64 hex for any 32 bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), (bytes) => {
        const r = generateSalt(() => bytes);
        expect(r.ok && isHex32(r.value)).toBe(true);
      }),
    );
  });
});
