import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeDatasetHash,
  createDatasetSnapshotEvent,
  createEntityStateChangeEvent,
  createScenarioReportEvent,
  generateSalt,
  hashCanonicalJson,
  isHex32,
  utf8Bytes,
} from '../../core/events';
import {
  FIXTURE_CREATED_AT,
  FIXTURE_DATASET_HASH,
  FIXTURE_DATASET_SNAPSHOT_HASH,
  FIXTURE_DATASET_SNAPSHOT_JSON,
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
  FIXTURE_SCENARIO_REPORT_HASH,
  FIXTURE_SCENARIO_REPORT_JSON,
  KECCAK_ABC,
  KECCAK_EMPTY,
  SHA3_256_ABC,
  SHA3_256_EMPTY,
} from '../../testing/eventFixtures';
import { createAttributes } from '../../core/model';
import { referenceKeccak256, referenceKeccak256OfText } from '../../testing/referenceKeccak';
import { viemKeccak256, webCryptoRandomBytes } from './keccak';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('known Keccak-256 vectors (R-8.3 AC1)', () => {
  it('viem and the second library both match the published values', () => {
    expect(viemKeccak256(enc(''))).toBe(KECCAK_EMPTY);
    expect(viemKeccak256(enc('abc'))).toBe(KECCAK_ABC);
    expect(referenceKeccak256(enc(''))).toBe(KECCAK_EMPTY);
    expect(referenceKeccak256(enc('abc'))).toBe(KECCAK_ABC);
  });

  it('is Keccak-256, not NIST SHA3-256', () => {
    expect(SHA3_256_EMPTY).not.toBe(KECCAK_EMPTY);
    expect(viemKeccak256(enc(''))).not.toBe(SHA3_256_EMPTY);
    expect(viemKeccak256(enc('abc'))).not.toBe(SHA3_256_ABC);
    // node:crypto's sha3-256 is the FIPS 202 function and reproduces the NIST values.
    const sha3 = (s: string): string => `0x${createHash('sha3-256').update(s).digest('hex')}`;
    expect(sha3('')).toBe(SHA3_256_EMPTY);
    expect(sha3('abc')).toBe(SHA3_256_ABC);
    expect(viemKeccak256(enc('abc'))).not.toBe(sha3('abc'));
  });

  it('returns lower-case 0x + 64 hex (66 characters, R-8.3 AC2)', () => {
    const h = viemKeccak256(enc('anything'));
    expect(h).toHaveLength(66);
    expect(isHex32(h)).toBe(true);
  });
});

describe('cross-check against the second implementation', () => {
  it('property: random byte arrays hash equally (covers the 136-byte rate boundary)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 600 }), (bytes) => {
        expect(viemKeccak256(bytes)).toBe(referenceKeccak256(bytes));
      }),
      { numRuns: 500 },
    );
    for (const n of [0, 1, 134, 135, 136, 137, 271, 272, 273]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff);
      expect(viemKeccak256(bytes)).toBe(referenceKeccak256(bytes));
    }
  });

  it('property: random strings hash equally through the core UTF-8 path', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (s) => {
        fc.pre(s.isWellFormed());
        const r = hashCanonicalJson(s, viemKeccak256);
        expect(r).toEqual({ ok: true, value: referenceKeccak256OfText(s) });
      }),
      { numRuns: 300 },
    );
  });

  it('non-ASCII text: UTF-8 bytes, same as the second library encoding the string itself', () => {
    for (const s of ['café – naïve', '日本語テキスト', '😀🚀', '\u00e9', 'e\u0301']) {
      expect(utf8Bytes(s)).toEqual(enc(s));
      expect(hashCanonicalJson(s, viemKeccak256)).toEqual({
        ok: true,
        value: referenceKeccak256OfText(s),
      });
    }
  });
});

const deps = {
  keccak256: viemKeccak256,
  randomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => i),
};

describe('full event creation with the production keccak (fixtures hashed by the second library)', () => {
  it('scenario_report', () => {
    const r = createScenarioReportEvent(
      {
        datasetHash: FIXTURE_DATASET_HASH,
        createdAt: FIXTURE_CREATED_AT,
        disrupted: ['a'],
        affected: ['c', 'b'],
        affectedRelationships: ['r2', 'r1'],
        flowTypes: ['goods'],
      },
      deps,
    );
    expect(r.ok && [r.value.salt, r.value.canonicalJson, r.value.eventHash]).toEqual([
      FIXTURE_SALT,
      FIXTURE_SCENARIO_REPORT_JSON,
      FIXTURE_SCENARIO_REPORT_HASH,
    ]);
  });
  it('entity_state_change', () => {
    const r = createEntityStateChangeEvent(
      {
        worldDatasetHash: FIXTURE_DATASET_HASH,
        createdAt: FIXTURE_CREATED_AT,
        entityKey: 'a',
        previousState: 'operational',
        newState: 'offline',
        note: 'Valve closed – café',
      },
      deps,
    );
    expect(r.ok && [r.value.canonicalJson, r.value.eventHash]).toEqual([
      FIXTURE_ENTITY_STATE_CHANGE_JSON,
      FIXTURE_ENTITY_STATE_CHANGE_HASH,
    ]);
  });
  it('dataset_snapshot', () => {
    const r = createDatasetSnapshotEvent(
      {
        datasetHash: FIXTURE_DATASET_HASH,
        createdAt: FIXTURE_CREATED_AT,
        entityCount: 2,
        relationshipCount: 1,
      },
      deps,
    );
    expect(r.ok && [r.value.canonicalJson, r.value.eventHash]).toEqual([
      FIXTURE_DATASET_SNAPSHOT_JSON,
      FIXTURE_DATASET_SNAPSHOT_HASH,
    ]);
  });
});

describe('webCryptoRandomBytes', () => {
  it('returns the requested number of bytes from crypto.getRandomValues', () => {
    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const out = webCryptoRandomBytes(32);
    expect(out).toBeInstanceOf(Uint8Array);
    expect(out).toHaveLength(32);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
  it('gives different salts, and so different hashes for identical data (R-8.4 AC1)', () => {
    const salts = new Set<string>();
    const hashes = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const r = createDatasetSnapshotEvent(
        {
          datasetHash: FIXTURE_DATASET_HASH,
          createdAt: FIXTURE_CREATED_AT,
          entityCount: 2,
          relationshipCount: 1,
        },
        { keccak256: viemKeccak256, randomBytes: webCryptoRandomBytes },
      );
      if (!r.ok) throw new Error('expected success');
      expect(isHex32(r.value.salt)).toBe(true);
      salts.add(r.value.salt);
      hashes.add(r.value.eventHash);
    }
    expect(salts.size).toBe(20);
    expect(hashes.size).toBe(20);
  });
  it('generateSalt accepts the production source', () => {
    const r = generateSalt(webCryptoRandomBytes);
    expect(r.ok && isHex32(r.value)).toBe(true);
  });
});

describe('no wallet and no network (R-8.3 AC3)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates and hashes events with network globals throwing and no window.ethereum', () => {
    const boom = (): never => {
      throw new Error('network access attempted');
    };
    const fetchSpy = vi.fn(boom);
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', boom);
    vi.stubGlobal('WebSocket', boom);
    vi.stubGlobal('EventSource', boom);
    vi.stubGlobal('navigator', { onLine: false });
    expect('window' in globalThis).toBe(false);
    expect('ethereum' in globalThis).toBe(false);

    const snap = createDatasetSnapshotEvent(
      {
        datasetHash: FIXTURE_DATASET_HASH,
        createdAt: FIXTURE_CREATED_AT,
        entityCount: 2,
        relationshipCount: 1,
      },
      { keccak256: viemKeccak256, randomBytes: webCryptoRandomBytes },
    );
    const state = createEntityStateChangeEvent(
      {
        worldDatasetHash: FIXTURE_DATASET_HASH,
        createdAt: FIXTURE_CREATED_AT,
        entityKey: 'a',
        previousState: 'operational',
        newState: 'offline',
      },
      { keccak256: viemKeccak256, randomBytes: webCryptoRandomBytes },
    );
    expect(snap.ok && state.ok).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('v1 dataset hash through the production keccak (viem)', () => {
  it('equals the literal computed by the second library', () => {
    const entity = (key: string, over: object) => ({
      key,
      type: 'supplier',
      typeLabel: 'Supplier',
      name: key,
      attributes: createAttributes({}),
      ...over,
    });
    const r = computeDatasetHash(
      {
        entities: [
          entity('b', { type: 'factory', typeLabel: 'Factory', name: 'Beta' }),
          entity('a', {
            name: 'Alpha',
            description: 'First',
            attributes: createAttributes({ region: 'north' }),
          }),
        ],
        relationships: [
          {
            key: 'r1',
            type: 'supplies',
            typeLabel: 'supplies',
            source: 'a',
            destination: 'b',
            attributes: createAttributes({}),
          },
        ],
      },
      viemKeccak256,
    );
    expect(r).toEqual({ ok: true, value: FIXTURE_DATASET_HASH });
  });
});
