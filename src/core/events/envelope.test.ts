import { describe, expect, it } from 'vitest';
import { MAX_DEPTH } from './canonicalJson';
import { canonicalizeEnvelope, buildEnvelope, validateEnvelope, EVENT_TYPES } from './envelope';

const HASH = '0xabababababababababababababababababababababababababababababababab';
const SALT = '0x0000000000000000000000000000000000000000000000000000000000000000';

const input = () => ({
  type: 'dataset_snapshot',
  worldDatasetHash: HASH,
  createdAt: 1700000000,
  salt: SALT,
  data: { relationshipCount: 1, entityCount: 2 },
});

const EXPECTED_SNAPSHOT =
  '{"createdAt":1700000000,"data":{"entityCount":2,"relationshipCount":1},"domain":"dataworld.event",' +
  '"salt":"0x0000000000000000000000000000000000000000000000000000000000000000","schemaVersion":1,"type":"dataset_snapshot","worldDatasetHash":"0xabababababababababababababababababababababababababababababababab"}';

function issues(r: ReturnType<typeof buildEnvelope>): string[] {
  if (r.ok) throw new Error('expected failure');
  return r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

describe('buildEnvelope', () => {
  it('adds the fixed domain and schemaVersion', () => {
    const r = buildEnvelope(input());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.domain).toBe('dataworld.event');
      expect(r.value.schemaVersion).toBe(1);
      expect(Object.keys(r.value).sort()).toEqual([
        'createdAt',
        'data',
        'domain',
        'salt',
        'schemaVersion',
        'type',
        'worldDatasetHash',
      ]);
    }
  });

  it('accepts all three approved types', () => {
    expect([...EVENT_TYPES]).toEqual([
      'scenario_report',
      'entity_state_change',
      'dataset_snapshot',
    ]);
    for (const type of EVENT_TYPES) expect(buildEnvelope({ ...input(), type }).ok).toBe(true);
  });

  it.each([
    'worldId',
    'world_id',
    'userId',
    'user_id',
    'name',
    'email',
    'id',
    'worldName',
    'extra',
  ])('rejects an extra top-level field "%s" (no account information in the envelope)', (field) => {
    expect(issues(buildEnvelope({ ...input(), [field]: 'x' }))).toEqual([
      'envelope:unexpected_field',
    ]);
  });

  it('rejects domain and schemaVersion supplied by the caller', () => {
    expect(issues(buildEnvelope({ ...input(), domain: 'dataworld.event' }))).toEqual([
      'envelope:unexpected_field',
    ]);
    expect(issues(buildEnvelope({ ...input(), schemaVersion: 1 }))).toEqual([
      'envelope:unexpected_field',
    ]);
  });

  it('rejects an own __proto__ field and symbol fields', () => {
    const withProto = JSON.parse(
      JSON.stringify({ ...input(), x: 1 }).replace('"x":1', '"__proto__":{"email":"a@b.c"}'),
    ) as unknown;
    expect(issues(buildEnvelope(withProto))).toEqual(['envelope:unexpected_field']);
    expect(issues(buildEnvelope({ ...input(), [Symbol('s')]: 1 }))).toEqual([
      'envelope:unexpected_field',
    ]);
  });

  it('reports missing fields', () => {
    const rest: Record<string, unknown> = input();
    delete rest.salt;
    expect(issues(buildEnvelope(rest))).toEqual(['salt:missing']);
    expect(issues(buildEnvelope({}))).toHaveLength(5);
  });

  it.each([null, undefined, 1, 'x', [], new Date(0), new Map()])(
    'rejects non-object input %#',
    (v) => {
      expect(issues(buildEnvelope(v))).toEqual(['envelope:not_an_object']);
    },
  );

  it.each([
    ['type', 'other', 'type:invalid'],
    ['type', 5, 'type:invalid'],
    ['worldDatasetHash', null, 'worldDatasetHash:invalid'],
    ['worldDatasetHash', '0x1234', 'worldDatasetHash:invalid'],
    [
      'worldDatasetHash',
      '0xabababababababababababababababababababababababababababababababab'.toUpperCase(),
      'worldDatasetHash:invalid',
    ],
    [
      'worldDatasetHash',
      'abababababababababababababababababababababababababababababababab',
      'worldDatasetHash:invalid',
    ],
    ['createdAt', 1.5, 'createdAt:invalid'],
    ['createdAt', -1, 'createdAt:invalid'],
    ['createdAt', NaN, 'createdAt:invalid'],
    ['createdAt', '1700000000', 'createdAt:invalid'],
    ['createdAt', 2 ** 53, 'createdAt:invalid'],
    ['salt', '0x12', 'salt:invalid'],
    ['salt', undefined, 'salt:invalid'],
    ['data', [], 'data:not_an_object'],
    ['data', null, 'data:not_an_object'],
    ['data', 'x', 'data:not_an_object'],
    ['data', new Date(0), 'data:not_an_object'],
    ['data', { a: 1.5 }, 'data:non_integer_number'],
    ['data', { a: undefined }, 'data:undefined_value'],
    ['data', { a: NaN }, 'data:non_finite_number'],
  ])('rejects invalid %s', (field, value, expected) => {
    expect(issues(buildEnvelope({ ...input(), [field]: value }))).toEqual([expected]);
  });

  it('does not echo values in issues', () => {
    const r = buildEnvelope({ ...input(), type: 'secret-type', extra: 'secret-extra' });
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});

describe('validateEnvelope', () => {
  it('accepts a complete envelope and rejects wrong constants', () => {
    const full = { domain: 'dataworld.event', schemaVersion: 1, ...input() };
    expect(validateEnvelope(full).ok).toBe(true);
    expect(issues(validateEnvelope({ ...full, domain: 'x' }))).toEqual(['domain:invalid']);
    expect(issues(validateEnvelope({ ...full, schemaVersion: 2 }))).toEqual([
      'schemaVersion:invalid',
    ]);
    const noDomain: Record<string, unknown> = { ...full };
    delete noDomain.domain;
    expect(issues(validateEnvelope(noDomain))).toEqual(['domain:missing']);
    expect(issues(validateEnvelope({ ...full, email: 'a@b.c' }))).toEqual([
      'envelope:unexpected_field',
    ]);
  });
});

describe('canonicalizeEnvelope', () => {
  it('fixed vector: dataset_snapshot', () => {
    const r = canonicalizeEnvelope(buildEnvelopeValue(input()));
    expect(r).toEqual({ ok: true, value: EXPECTED_SNAPSHOT });
  });

  it('fixed vector: entity_state_change with NFD note and nested data', () => {
    const r = canonicalizeEnvelope(
      buildEnvelopeValue({
        type: 'entity_state_change',
        worldDatasetHash: HASH,
        createdAt: 1,
        salt: SALT,
        data: { note: 'caf\u0065\u0301', newState: 'down', previousState: 'up', entityKey: 'E-1' },
      }),
    );
    expect(r).toEqual({
      ok: true,
      value:
        '{"createdAt":1,"data":{"entityKey":"E-1","newState":"down","note":"caf\u00e9","previousState":"up"},' +
        '"domain":"dataworld.event","salt":"0x0000000000000000000000000000000000000000000000000000000000000000","schemaVersion":1,"type":"entity_state_change",' +
        '"worldDatasetHash":"0xabababababababababababababababababababababababababababababababab"}',
    });
  });

  it('fixed vector: scenario_report with arrays and empty data', () => {
    const r = canonicalizeEnvelope(
      buildEnvelopeValue({
        type: 'scenario_report',
        worldDatasetHash: HASH,
        createdAt: 1700000001,
        salt: SALT,
        data: { affectedKeys: ['b', 'a'], counts: { affected: 2, disrupted: 1 }, flowTypes: [] },
      }),
    );
    expect(r).toEqual({
      ok: true,
      value:
        '{"createdAt":1700000001,"data":{"affectedKeys":["b","a"],"counts":{"affected":2,"disrupted":1},"flowTypes":[]},' +
        '"domain":"dataworld.event","salt":"0x0000000000000000000000000000000000000000000000000000000000000000","schemaVersion":1,"type":"scenario_report",' +
        '"worldDatasetHash":"0xabababababababababababababababababababababababababababababababab"}',
    });
  });

  it('does not depend on input key order', () => {
    const a = canonicalizeEnvelope({
      domain: 'dataworld.event',
      schemaVersion: 1,
      ...input(),
    });
    const i = input();
    const b = canonicalizeEnvelope({
      data: i.data,
      salt: i.salt,
      createdAt: i.createdAt,
      worldDatasetHash: i.worldDatasetHash,
      type: i.type,
      schemaVersion: 1,
      domain: 'dataworld.event',
    });
    expect(a).toEqual(b);
  });

  it('changing any single field changes the output', () => {
    const base = canonicalizeEnvelope(buildEnvelopeValue(input()));
    const OTHER = '0x' + 'cd'.repeat(32);
    const variants = [
      { ...input(), type: 'scenario_report' },
      { ...input(), worldDatasetHash: OTHER },
      { ...input(), createdAt: 1700000001 },
      { ...input(), salt: OTHER },
      { ...input(), data: { relationshipCount: 1, entityCount: 3 } },
      { ...input(), data: { relationshipCount: 1, entityCount: 2, extra: null } },
    ];
    for (const v of variants) {
      const r = canonicalizeEnvelope(buildEnvelopeValue(v));
      expect(r.ok).toBe(true);
      expect(r).not.toEqual(base);
    }
  });

  it('returns a validation error instead of throwing for bad envelopes', () => {
    const r = canonicalizeEnvelope({ ...input(), email: 'a@b.c' });
    expect(r.ok).toBe(false);
  });
});

function nestedData(levels: number): Record<string, unknown> {
  // `levels` objects in total, the outermost being `data` itself.
  let v: Record<string, unknown> = {};
  for (let i = 1; i < levels; i++) v = { k: v };
  return v;
}

describe('envelope depth', () => {
  it('accepts data that puts the whole envelope exactly at MAX_DEPTH', () => {
    const data = nestedData(MAX_DEPTH - 1);
    const built = buildEnvelope({ ...input(), data });
    expect(built.ok).toBe(true);
    const env = { domain: 'dataworld.event', schemaVersion: 1, ...input(), data };
    expect(validateEnvelope(env).ok).toBe(true);
    expect(() => canonicalizeEnvelope(env)).not.toThrow();
    expect(canonicalizeEnvelope(env).ok).toBe(true);
  });

  it('rejects data one level deeper without throwing', () => {
    const data = nestedData(MAX_DEPTH);
    const env = { domain: 'dataworld.event', schemaVersion: 1, ...input(), data };
    expect(issues(buildEnvelope({ ...input(), data }))).toEqual(['data:max_depth_exceeded']);
    expect(issues(validateEnvelope(env))).toEqual(['data:max_depth_exceeded']);
    expect(() => canonicalizeEnvelope(env)).not.toThrow();
    const r = canonicalizeEnvelope(env);
    expect(r.ok).toBe(false);
  });
});

function buildEnvelopeValue(v: unknown): unknown {
  const r = buildEnvelope(v);
  if (!r.ok) throw new Error('build failed');
  return r.value;
}
