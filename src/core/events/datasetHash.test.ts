import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_DATASET_HASH,
  FIXTURE_DATASET_HASH_BAD_DOMAIN,
  FIXTURE_DATASET_HASH_VERSION_2,
  FIXTURE_DATASET_JSON,
  FIXTURE_DATASET_JSON_BAD_DOMAIN,
  FIXTURE_DATASET_JSON_VERSION_2,
  FIXTURE_EMPTY_DATASET_HASH,
  FIXTURE_EMPTY_DATASET_JSON,
  KECCAK_EMPTY,
} from '../../testing/eventFixtures';
import { referenceKeccak256, referenceKeccak256OfText } from '../../testing/referenceKeccak';
import { buildWorld, type BuildWorldInput, type WorldMetadata } from '../ingest/buildWorld';
import type {
  EdgeMapping,
  EntityMapping,
  ImportTable,
  RelationshipMapping,
} from '../ingest/mapping';
import { createAttributes, type Entity, type Relationship, type World } from '../model';
import {
  canonicalDatasetJson,
  computeDatasetHash,
  DATASET_HASH_DOMAIN,
  DATASET_HASH_SCHEMA_VERSION,
  verifyDatasetHash,
} from './datasetHash';

const entity = (over: Partial<Entity> & { key: string }): Entity => ({
  type: 'supplier',
  typeLabel: 'Supplier',
  name: over.key.toUpperCase(),
  attributes: createAttributes({}),
  ...over,
});
const rel = (over: Partial<Relationship> & { key: string }): Relationship => ({
  type: 'supplies',
  typeLabel: 'supplies',
  source: 'a',
  destination: 'b',
  attributes: createAttributes({}),
  ...over,
});

// Entities deliberately listed out of key order.
const FIXTURE: Pick<World, 'entities' | 'relationships'> = {
  entities: [
    entity({ key: 'b', type: 'factory', typeLabel: 'Factory', name: 'Beta' }),
    entity({
      key: 'a',
      name: 'Alpha',
      description: 'First',
      attributes: createAttributes({ region: 'north' }),
    }),
  ],
  relationships: [rel({ key: 'r1' })],
};

function pick<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error('missing');
  return v;
}
function text(r: { ok: boolean; value?: string }): string {
  if (!r.ok || r.value === undefined) throw new Error('expected success');
  return r.value;
}
function fail(r: { ok: boolean; error?: { issues: readonly { field: string; issue: string }[] } }) {
  if (r.ok || !r.error) throw new Error('expected failure');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}
const hash = (w: Pick<World, 'entities' | 'relationships'>): string =>
  text(computeDatasetHash(w, referenceKeccak256));

describe('canonical dataset JSON and hash (fixed v1 field set)', () => {
  it('matches the hand-written canonical string and the independently computed hash', () => {
    expect(text(canonicalDatasetJson(FIXTURE))).toBe(FIXTURE_DATASET_JSON);
    expect(referenceKeccak256OfText(FIXTURE_DATASET_JSON)).toBe(FIXTURE_DATASET_HASH);
    expect(hash(FIXTURE)).toBe(FIXTURE_DATASET_HASH);
  });

  it('hashes an empty world as keccak256 of the v1 document with empty lists', () => {
    const json = FIXTURE_EMPTY_DATASET_JSON;
    expect(text(canonicalDatasetJson({ entities: [], relationships: [] }))).toBe(json);
    expect(hash({ entities: [], relationships: [] })).toBe(FIXTURE_EMPTY_DATASET_HASH);
    expect(referenceKeccak256OfText(json)).toBe(FIXTURE_EMPTY_DATASET_HASH);
    expect(hash({ entities: [], relationships: [] })).not.toBe(KECCAK_EMPTY);
  });

  it('omits an absent description, and an empty description differs from an absent one', () => {
    const none = { entities: [entity({ key: 'a' })], relationships: [] };
    const empty = { entities: [entity({ key: 'a', description: '' })], relationships: [] };
    expect(text(canonicalDatasetJson(none))).not.toContain('description');
    expect(hash(none)).not.toBe(hash(empty));
  });

  it('is independent of entity, relationship and attribute order', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 6 }),
        fc.dictionary(fc.string({ minLength: 1, maxLength: 4 }), fc.string({ maxLength: 4 })),
        (keys, attrs) => {
          const entities = keys.map((k) =>
            entity({ key: k, attributes: createAttributes(Object.entries(attrs)) }),
          );
          const relationships = keys.map((k) => rel({ key: `r:${k}`, source: k, destination: k }));
          const reversedAttrs = createAttributes([...Object.entries(attrs)].reverse());
          const shuffled = {
            entities: [...entities].reverse().map((e) => ({ ...e, attributes: reversedAttrs })),
            relationships: [...relationships].reverse(),
          };
          expect(hash(shuffled)).toBe(hash({ entities, relationships }));
        },
      ),
    );
  });

  it('changes when any hashed field changes', () => {
    const base = hash(FIXTURE);
    const a = pick(FIXTURE.entities, 1);
    const b = pick(FIXTURE.entities, 0);
    const r = pick(FIXTURE.relationships, 0);
    const variants: Pick<World, 'entities' | 'relationships'>[] = [
      { entities: [b, { ...a, key: 'a2' }], relationships: [r] },
      { entities: [b, { ...a, type: 'other' }], relationships: [r] },
      { entities: [b, { ...a, typeLabel: 'Other' }], relationships: [r] },
      { entities: [b, { ...a, name: 'Alpha2' }], relationships: [r] },
      { entities: [b, { ...a, description: 'Second' }], relationships: [r] },
      {
        entities: [b, { ...a, attributes: createAttributes({ region: 'south' }) }],
        relationships: [r],
      },
      {
        entities: [b, { ...a, attributes: createAttributes({ area: 'north' }) }],
        relationships: [r],
      },
      { entities: [b], relationships: [] },
      { entities: [a, b], relationships: [{ ...r, key: 'r2' }] },
      { entities: [a, b], relationships: [{ ...r, type: 'ships' }] },
      { entities: [a, b], relationships: [{ ...r, typeLabel: 'Ships' }] },
      { entities: [a, b], relationships: [{ ...r, source: 'b', destination: 'a' }] },
      { entities: [a, b], relationships: [{ ...r, attributes: createAttributes({ x: '1' }) }] },
      { entities: [a, b], relationships: [r, { ...r, key: 'r9' }] },
    ];
    const hashes = variants.map(hash);
    for (const h of hashes) expect(h).not.toBe(base);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('ignores world metadata: id, name, description, source label, flags, revision, hash', () => {
    const meta = (over: Partial<World>): World => ({
      id: 'w1',
      name: 'N',
      sourceLabel: 'S',
      isSynthetic: false,
      schemaVersion: 1,
      flowTypes: ['goods'],
      createdAt: 1,
      revision: 1,
      ...FIXTURE,
      ...over,
    });
    const base = hash(meta({}));
    expect(hash(meta({ id: 'other', name: 'Renamed', description: 'd', sourceLabel: 'T' }))).toBe(
      base,
    );
    expect(hash(meta({ isSynthetic: true, flowTypes: [], createdAt: 99, revision: 7 }))).toBe(base);
    expect(hash(meta({ datasetHash: `0x${'11'.repeat(32)}` }))).toBe(base);
    expect(base).toBe(FIXTURE_DATASET_HASH);
  });

  it('excludes world flowTypes: changing only flowTypes leaves the hash unchanged (decision A)', () => {
    const w = (flowTypes: string[]): World => ({
      id: 'w1',
      name: 'N',
      sourceLabel: 'S',
      isSynthetic: false,
      schemaVersion: 1,
      flowTypes,
      createdAt: 1,
      revision: 1,
      ...FIXTURE,
    });
    expect(hash(w(['goods']))).toBe(hash(w(['goods', 'information', 'money'])));
    expect(hash(w([]))).toBe(FIXTURE_DATASET_HASH);
  });

  it('includes entity typeLabel (decision B)', () => {
    const a = { entities: [entity({ key: 'a', typeLabel: 'Supplier' })], relationships: [] };
    const b = { entities: [entity({ key: 'a', typeLabel: 'Vendor' })], relationships: [] };
    expect(hash(a)).not.toBe(hash(b));
    expect(text(canonicalDatasetJson(b))).toContain('"typeLabel":"Vendor"');
  });

  it('includes relationship typeLabel (decision B)', () => {
    const mk = (typeLabel: string) => ({
      entities: [entity({ key: 'a' }), entity({ key: 'b' })],
      relationships: [rel({ key: 'r1', typeLabel })],
    });
    expect(hash(mk('supplies'))).not.toBe(hash(mk('ships to')));
    expect(text(canonicalDatasetJson(mk('ships to')))).toContain('"typeLabel":"ships to"');
  });

  it('hashes NFC and NFD forms of the same text identically', () => {
    const nfc = { entities: [entity({ key: 'k', name: 'caf\u00e9' })], relationships: [] };
    const nfd = { entities: [entity({ key: 'k', name: 'cafe\u0301' })], relationships: [] };
    expect(hash(nfc)).toBe(hash(nfd));
  });

  it('keeps __proto__ attribute keys as data', () => {
    const attrs = createAttributes([['__proto__', 'x']]);
    const w = { entities: [entity({ key: 'a', attributes: attrs })], relationships: [] };
    expect(text(canonicalDatasetJson(w))).toContain('"attributes":{"__proto__":"x"}');
  });

  it('requires attribute values to be strings (R-8.5) and a well-formed shape', () => {
    const bad = (e: unknown, r: unknown = []) =>
      computeDatasetHash({ entities: e, relationships: r } as never, referenceKeccak256);
    expect(fail(bad([{ ...entity({ key: 'a' }), attributes: { n: 1 } }]))).toEqual([
      'entities[0].attributes:not_a_string',
    ]);
    expect(fail(bad([{ ...entity({ key: 'a' }), attributes: null }]))).toEqual([
      'entities[0].attributes:not_an_object',
    ]);
    expect(fail(bad([{ ...entity({ key: 'a' }), name: 5 }]))).toEqual([
      'entities[0].name:not_a_string',
    ]);
    expect(fail(bad([{ ...entity({ key: 'a' }), description: 5 }]))).toEqual([
      'entities[0].description:not_a_string',
    ]);
    expect(fail(bad('x'))).toEqual(['entities:not_an_array']);
    expect(fail(bad([null]))).toEqual(['entities[0]:not_an_object']);
    expect(fail(bad([], [{ ...rel({ key: 'r' }), source: undefined }]))).toEqual([
      'relationships[0].source:not_a_string',
    ]);
  });

  it('rejects duplicate keys (also after NFC) and lone surrogates', () => {
    const dup = { entities: [entity({ key: 'a' }), entity({ key: 'a' })], relationships: [] };
    expect(fail(computeDatasetHash(dup, referenceKeccak256))).toEqual(['entities:duplicate_key']);
    const nfcDup = {
      entities: [entity({ key: '\u00e9' }), entity({ key: 'e\u0301' })],
      relationships: [],
    };
    expect(fail(computeDatasetHash(nfcDup, referenceKeccak256))).toEqual([
      'entities:duplicate_key',
    ]);
    const lone = { entities: [entity({ key: 'a', name: '\ud800' })], relationships: [] };
    expect(fail(computeDatasetHash(lone, referenceKeccak256))).toEqual(['world:lone_surrogate']);
  });

  it('rejects duplicate relationship keys (also after NFC)', () => {
    const dup = { entities: [], relationships: [rel({ key: 'r' }), rel({ key: 'r' })] };
    expect(fail(computeDatasetHash(dup, referenceKeccak256))).toEqual([
      'relationships:duplicate_key',
    ]);
    const nfcDup = {
      entities: [],
      relationships: [rel({ key: '\u00e9' }), rel({ key: 'e\u0301' })],
    };
    expect(fail(computeDatasetHash(nfcDup, referenceKeccak256))).toEqual([
      'relationships:duplicate_key',
    ]);
  });

  it('returns a typed error when the injected keccak is malformed', () => {
    expect(fail(computeDatasetHash(FIXTURE, () => '0x00'))).toEqual(['keccak256:invalid_output']);
  });
});

describe('version tag (domain and schemaVersion) in the hashed bytes', () => {
  it('exposes the v1 constants', () => {
    expect(DATASET_HASH_DOMAIN).toBe('dataworld.dataset');
    expect(DATASET_HASH_SCHEMA_VERSION).toBe(1);
  });

  it('passes bytes that start with the domain and end with schemaVersion 1 to keccak', () => {
    let captured: Uint8Array | undefined;
    const r = computeDatasetHash(FIXTURE, (bytes) => {
      captured = bytes;
      return referenceKeccak256(bytes);
    });
    expect(r.ok).toBe(true);
    if (captured === undefined) throw new Error('keccak was not called');
    const decoded = new TextDecoder().decode(captured);
    expect(decoded.startsWith('{"domain":"dataworld.dataset","entities":')).toBe(true);
    expect(decoded.endsWith('"schemaVersion":1}')).toBe(true);
    expect(decoded).toBe(FIXTURE_DATASET_JSON);
  });

  it('a different domain or schemaVersion gives a different, independently computed hash', () => {
    expect(referenceKeccak256OfText(FIXTURE_DATASET_JSON_BAD_DOMAIN)).toBe(
      FIXTURE_DATASET_HASH_BAD_DOMAIN,
    );
    expect(referenceKeccak256OfText(FIXTURE_DATASET_JSON_VERSION_2)).toBe(
      FIXTURE_DATASET_HASH_VERSION_2,
    );
    const all = [
      FIXTURE_DATASET_HASH,
      FIXTURE_DATASET_HASH_BAD_DOMAIN,
      FIXTURE_DATASET_HASH_VERSION_2,
    ];
    expect(new Set(all).size).toBe(3);
    expect(FIXTURE_DATASET_JSON_BAD_DOMAIN).not.toBe(FIXTURE_DATASET_JSON);
    expect(FIXTURE_DATASET_JSON_VERSION_2).not.toBe(FIXTURE_DATASET_JSON);
  });
});

describe('verifyDatasetHash', () => {
  it('recomputes v1 and compares', () => {
    expect(verifyDatasetHash(FIXTURE, FIXTURE_DATASET_HASH, referenceKeccak256)).toEqual({
      ok: true,
      value: true,
    });
    expect(verifyDatasetHash(FIXTURE, FIXTURE_DATASET_HASH_VERSION_2, referenceKeccak256)).toEqual({
      ok: true,
      value: false,
    });
    expect(verifyDatasetHash(FIXTURE, FIXTURE_DATASET_HASH, referenceKeccak256, 1)).toEqual({
      ok: true,
      value: true,
    });
  });
  it('rejects any explicitly stated version other than 1 with a typed error', () => {
    for (const v of [0, 2, '1', null, 1.5]) {
      expect(fail(verifyDatasetHash(FIXTURE, FIXTURE_DATASET_HASH, referenceKeccak256, v))).toEqual(
        ['schemaVersion:unsupported_version'],
      );
    }
  });
  it('propagates validation errors', () => {
    const dup = { entities: [entity({ key: 'a' }), entity({ key: 'a' })], relationships: [] };
    expect(fail(verifyDatasetHash(dup, FIXTURE_DATASET_HASH, referenceKeccak256))).toEqual([
      'entities:duplicate_key',
    ]);
  });
});

// ---- Equal dataset hash from both import modes (R-8.5 AC1, P3.4 equivalence) -----------------

function table(headers: string[], rows: string[][]): ImportTable {
  return { headers, rows: rows.map((cells, i) => ({ row: 2 + i, cells })) };
}
function readCsv(file: string): { headers: string[]; rows: string[][] } {
  const raw = readFileSync(new URL(`../../data/sample/${file}`, import.meta.url), 'utf8');
  const [header, ...rows] = raw.split('\n').filter((l) => l.length > 0);
  return { headers: (header ?? '').split(','), rows: rows.map((r) => r.split(',')) };
}
const META: WorldMetadata = {
  id: 'sample',
  name: 'Sample',
  sourceLabel: 'Synthetic demo data',
  isSynthetic: true,
  flowTypes: ['goods'],
  createdAt: 0,
  revision: 1,
};
function built(input: BuildWorldInput): World {
  const r = buildWorld(input);
  if (!r.ok) throw new Error('expected a world');
  return r.value.world;
}

describe('dataset hash across import modes on the sample dataset', () => {
  const ent = readCsv('entities.csv');
  const relCsv = readCsv('relationships.csv');
  const relMapping: RelationshipMapping = {
    source: 0,
    destination: 1,
    type: 2,
    id: 3,
    attributes: [4],
  };
  const noDescription: EntityMapping = {
    id: 0,
    type: 1,
    name: 2,
    description: null,
    attributes: [],
  };

  const byId = new Map(ent.rows.map((r) => [r[0] ?? '', r]));
  const edgeHeaders = [
    'source',
    'destination',
    'source type',
    'destination type',
    'source name',
    'destination name',
    'type',
    'id',
    'data_label',
  ];
  const edgeRows = relCsv.rows.map((r) => {
    const s = byId.get(r[0] ?? '') ?? [];
    const d = byId.get(r[1] ?? '') ?? [];
    return [
      r[0] ?? '',
      r[1] ?? '',
      s[1] ?? '',
      d[1] ?? '',
      s[2] ?? '',
      d[2] ?? '',
      r[2] ?? '',
      r[3] ?? '',
      r[4] ?? '',
    ];
  });
  const edgeMapping: EdgeMapping = {
    source: 0,
    destination: 1,
    sourceType: 2,
    destinationType: 3,
    sourceName: 4,
    destinationName: 5,
    type: 6,
    id: 7,
    attributes: [8],
  };
  const modeA = (mapping: EntityMapping, meta: WorldMetadata = META): World =>
    built({
      mode: 'A',
      entities: { table: table(ent.headers, ent.rows), mapping },
      relationships: { table: table(relCsv.headers, relCsv.rows), mapping: relMapping },
      options: { skipInvalid: false },
      metadata: meta,
    });
  const modeB = (meta: WorldMetadata = META): World =>
    built({
      mode: 'B',
      edges: { table: table(edgeHeaders, edgeRows), mapping: edgeMapping },
      options: { skipInvalid: false },
      metadata: meta,
    });

  it('Mode A (no description or entity attributes) and Mode B give the same dataset hash', () => {
    const a = modeA(noDescription);
    const b = modeB();
    expect(a.entities).toHaveLength(45);
    expect(a.relationships).toHaveLength(75);
    expect(hash(b)).toBe(hash(a));
    expect(hash(a)).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('stays equal when the two imports carry different world ids, names and timestamps', () => {
    const other: WorldMetadata = {
      ...META,
      id: 'another-id',
      name: 'Another name',
      createdAt: 1_700_000_000,
      revision: 5,
    };
    expect(hash(modeB(other))).toBe(hash(modeA(noDescription)));
  });

  it('is stable when the same file is imported twice', () => {
    expect(hash(modeA(noDescription))).toBe(hash(modeA(noDescription)));
  });

  it('differs for a Mode A world that carries descriptions and attributes (content is hashed)', () => {
    const full: EntityMapping = { id: 0, type: 1, name: 2, description: 3, attributes: [4] };
    const rich = modeA(full);
    expect(hash(rich)).not.toBe(hash(modeB()));
    expect(hash(rich)).not.toBe(hash(modeA(noDescription)));
    const descOnly = modeA({ ...noDescription, description: 3 });
    expect(hash(descOnly)).not.toBe(hash(modeA(noDescription)));
  });
});
