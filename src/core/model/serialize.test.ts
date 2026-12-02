import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeWorld } from '../../testing/repository-contract/fixtures';
import { canonicalizeWorld, createAttributes, parseWorld, serializeWorld } from './serialize';
import type { Entity, Relationship, World } from './types';

const HOSTILE = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'];

const anyText = fc.oneof(
  fc.constantFrom(...HOSTILE),
  fc.string({ unit: 'grapheme', maxLength: 12 }),
  fc
    .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 8 })
    .map((codes) => String.fromCharCode(...codes)),
);
const keyText = anyText.filter((s) => s.length >= 1);

const attributesArb = fc
  .array(fc.tuple(keyText, anyText), { maxLength: 5 })
  .map((entries) => createAttributes(entries));

function worldArb(): fc.Arbitrary<World> {
  return fc
    .tuple(
      fc.uniqueArray(keyText, { minLength: 1, maxLength: 6 }),
      fc.array(anyText, { maxLength: 4 }),
      fc.option(anyText, { nil: undefined }),
      fc.array(fc.tuple(anyText, anyText, attributesArb, fc.nat(), fc.nat()), {
        minLength: 6,
        maxLength: 6,
      }),
    )
    .chain(([keys, flowTypes, description, filler]) =>
      fc
        .tuple(
          fc.uniqueArray(keyText, { maxLength: 4 }),
          fc.array(fc.tuple(fc.nat({ max: keys.length - 1 }), fc.nat({ max: keys.length - 1 })), {
            minLength: 4,
            maxLength: 4,
          }),
          fc.nat({ max: 4 }),
          fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
          fc.integer({ min: 0, max: 1000 }),
          fc.boolean(),
        )
        .map(([relKeys, ends, relCount, createdAt, revision, isSynthetic]) => {
          const entities: Entity[] = keys.map((key, i) => {
            const f = at(filler, i % filler.length);
            const e: Entity = {
              key,
              type: f[0] || 't',
              typeLabel: f[1] || 'T',
              name: f[0] || 'n',
              attributes: f[2],
            };
            return i % 2 === 0 && description !== undefined ? { ...e, description } : e;
          });
          const relationships: Relationship[] = relKeys.slice(0, relCount).map((key, i) => {
            const [s, d] = at(ends, i % ends.length);
            return {
              key,
              type: 'rt',
              typeLabel: 'RT',
              source: at(keys, s),
              destination: at(keys, d),
              attributes: createAttributes([[at(HOSTILE, i % HOSTILE.length), 'v']]),
            };
          });
          const w: World = {
            id: 'w',
            name: 'World',
            ...(description === undefined ? {} : { description }),
            sourceLabel: 'src',
            isSynthetic,
            schemaVersion: 1,
            flowTypes,
            entities,
            relationships,
            createdAt,
            revision,
          };
          return w;
        }),
    );
}

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error('index out of range');
  return v;
}

function base(): World {
  return { ...makeWorld(), createdAt: 1000, revision: 1 };
}

function issuesOf(r: ReturnType<typeof parseWorld>): string[] {
  return r.ok ? [] : r.error.issues.map((i) => `${i.field}:${i.issue}`);
}

describe('serialization properties', () => {
  it('round trips: parse(serialize(w)) strictly equals canonicalize(w)', () => {
    fc.assert(
      fc.property(worldArb(), (w) => {
        const parsed = parseWorld(serializeWorld(w));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.value).toStrictEqual(canonicalizeWorld(w));
      }),
      { numRuns: 200 },
    );
  });

  it('is deterministic and independent of input ordering', () => {
    fc.assert(
      fc.property(worldArb(), (w) => {
        const shuffled: World = {
          ...w,
          entities: [...w.entities].reverse(),
          relationships: [...w.relationships].reverse(),
          flowTypes: [...w.flowTypes].reverse(),
        };
        expect(serializeWorld(shuffled)).toBe(serializeWorld(w));
        const text = serializeWorld(w);
        const parsed = parseWorld(text);
        expect(parsed.ok && serializeWorld(parsed.value)).toBe(text);
      }),
      { numRuns: 100 },
    );
  });
});

describe('canonical form', () => {
  it('sorts entities, relationships, attributes, flowTypes and object keys by code unit', () => {
    const w = base();
    const input: World = {
      ...w,
      flowTypes: ['b', 'a', 'B', 'a'],
      entities: [
        { ...at(w.entities, 2), key: 'z' },
        {
          ...at(w.entities, 0),
          key: 'B',
          attributes: createAttributes({ y: '1', a: '2' }),
        },
        { ...at(w.entities, 1), key: 'a' },
      ],
      relationships: [],
    };
    const out = canonicalizeWorld(input);
    expect(out.entities.map((e) => e.key)).toEqual(['B', 'a', 'z']);
    expect(out.flowTypes).toEqual(['B', 'a', 'a', 'b']);
    expect(Object.keys(out.entities[0]?.attributes ?? {})).toEqual(['a', 'y']);
    const keys = Object.keys(JSON.parse(serializeWorld(input)) as object);
    expect(keys).toEqual([...keys].sort());
  });

  it('emits integer-like attribute keys in code-unit order, not numeric order', () => {
    const w = base();
    const input: World = {
      ...w,
      entities: [
        {
          ...at(w.entities, 0),
          attributes: createAttributes({ a: '1', '10': '2', '2': '3' }),
        },
      ],
      relationships: [],
    };
    const text = serializeWorld(input);
    expect(text).toContain('"attributes":{"10":"2","2":"3","a":"1"}');
    const parsed = parseWorld(text);
    expect(parsed.ok && serializeWorld(parsed.value)).toBe(text);
  });

  it('returns a frozen value with null-prototype attributes', () => {
    const out = canonicalizeWorld(base());
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.entities[0])).toBe(true);
    expect(Object.getPrototypeOf(out.entities[0]?.attributes)).toBeNull();
    const parsed = parseWorld(serializeWorld(base()));
    expect(parsed.ok && Object.isFrozen(parsed.value.entities)).toBe(true);
    expect(parsed.ok && Object.getPrototypeOf(parsed.value.entities[0]?.attributes)).toBeNull();
  });
});

describe('prototype pollution', () => {
  it('keeps hostile attribute keys as own data and leaves Object.prototype unchanged', () => {
    const before = Object.getOwnPropertyNames(Object.prototype).sort();
    const json =
      '{"id":"w","name":"n","sourceLabel":"s","isSynthetic":true,"schemaVersion":1,"flowTypes":[],' +
      '"entities":[{"key":"a","type":"t","typeLabel":"T","name":"n","attributes":' +
      '{"__proto__":"x","constructor":"y","prototype":"z","polluted":"p"}}],' +
      '"relationships":[],"createdAt":1,"revision":1}';
    const r = parseWorld(json);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const attrs = r.value.entities[0]?.attributes as Record<string, string>;
    expect(Object.getPrototypeOf(attrs)).toBeNull();
    expect(Object.keys(attrs)).toEqual(['__proto__', 'constructor', 'polluted', 'prototype']);
    expect(Object.getOwnPropertyDescriptor(attrs, '__proto__')?.value).toBe('x');
    const reparsed = JSON.parse(serializeWorld(r.value)) as { entities: { attributes: unknown }[] };
    expect(Object.entries(reparsed.entities[0]?.attributes as object)).toEqual([
      ['__proto__', 'x'],
      ['constructor', 'y'],
      ['polluted', 'p'],
      ['prototype', 'z'],
    ]);
    expect(serializeWorld(r.value)).toContain('"__proto__":"x"');
    expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(before);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it('keeps hostile entity keys as data and rejects hostile top-level fields', () => {
    const w = base();
    const hostile: World = {
      ...w,
      entities: HOSTILE.map((key) => ({ ...at(w.entities, 0), key })),
      relationships: [],
    };
    const r = parseWorld(serializeWorld(hostile));
    expect(r.ok && r.value.entities.map((e) => e.key)).toEqual([...HOSTILE].sort());
    const top = JSON.stringify(w).slice(0, -1) + ',"__proto__":{"polluted":"yes"}}';
    expect(issuesOf(parseWorld(top))).toContain('world:unknown_field');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const ctor = JSON.stringify(w).slice(0, -1) + ',"constructor":{"prototype":{"x":1}}}';
    expect(issuesOf(parseWorld(ctor))).toContain('world:unknown_field');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('createAttributes accepts records and entry lists', () => {
    const a = createAttributes(JSON.parse('{"__proto__":"v","k":"w"}') as Record<string, string>);
    expect(Object.getPrototypeOf(a)).toBeNull();
    expect(Object.keys(a)).toEqual(['__proto__', 'k']);
    expect(Object.keys(createAttributes([['q', '1']]))).toEqual(['q']);
  });
});

describe('parseWorld hostile input', () => {
  const good = (): Record<string, unknown> => JSON.parse(JSON.stringify(base())) as never;
  const parse = (o: unknown): ReturnType<typeof parseWorld> => parseWorld(JSON.stringify(o));

  it('accepts a valid world', () => {
    expect(parseWorld(serializeWorld(base())).ok).toBe(true);
  });

  it.each(['', '{', 'nope', 'undefined', '{"a":1,}'])('rejects invalid JSON %j', (text) => {
    expect(issuesOf(parseWorld(text))).toEqual(['world:invalid_json']);
  });

  it.each([['null'], ['[]'], ['5'], ['"s"']])('rejects non-object JSON %s', (text) => {
    expect(parseWorld(text).ok).toBe(false);
  });

  it('rejects wrong types', () => {
    expect(parse({ ...good(), name: 5 }).ok).toBe(false);
    expect(parse({ ...good(), entities: {} }).ok).toBe(false);
    expect(parse({ ...good(), createdAt: '1' }).ok).toBe(false);
    expect(parse({ ...good(), revision: 1.5 }).ok).toBe(false);
    expect(parse({ ...good(), revision: -1 }).ok).toBe(false);
    expect(parse({ ...good(), schemaVersion: 2 }).ok).toBe(false);
    expect(parse({ ...good(), flowTypes: [1] }).ok).toBe(false);
  });

  it('rejects missing createdAt and revision', () => {
    const w = good();
    delete w.createdAt;
    delete w.revision;
    expect(issuesOf(parse(w))).toEqual(['createdAt:invalid_number', 'revision:invalid_number']);
  });

  it('rejects dangling relationships and duplicate keys', () => {
    const w = good();
    const rels = w.relationships as Record<string, unknown>[];
    expect(
      issuesOf(parse({ ...w, relationships: [{ ...rels[0], destination: 'missing' }] })),
    ).toContain('relationships[0].destination:unknown_entity');
    const ents = w.entities as unknown[];
    expect(issuesOf(parse({ ...w, entities: [...ents, ents[0]] }))).toContain(
      'entities[3].key:duplicate',
    );
  });

  it('rejects unknown fields at every level', () => {
    const w = good();
    const ents = w.entities as Record<string, unknown>[];
    const rels = w.relationships as Record<string, unknown>[];
    expect(issuesOf(parse({ ...w, extra: 1 }))).toContain('world:unknown_field');
    expect(
      issuesOf(parse({ ...w, entities: [{ ...ents[0], extra: 1 }], relationships: [] })),
    ).toContain('entities[0]:unknown_field');
    expect(issuesOf(parse({ ...w, relationships: [{ ...rels[0], extra: 1 }] }))).toContain(
      'relationships[0]:unknown_field',
    );
  });

  it('rejects NaN and Infinity (serialized as null) and non-string attribute values', () => {
    const w = base();
    expect(parseWorld(serializeWorld({ ...w, createdAt: Number.NaN })).ok).toBe(false);
    expect(parseWorld(serializeWorld({ ...w, revision: Infinity })).ok).toBe(false);
    expect(parseWorld('{"createdAt":NaN}').ok).toBe(false);
    const g = good();
    const ents = g.entities as Record<string, unknown>[];
    expect(parse({ ...g, entities: [{ ...ents[0], attributes: { a: 1 } }] }).ok).toBe(false);
  });

  it('never echoes input values in errors', () => {
    const secret = 'TOP-SECRET-VALUE';
    const r = parse({ ...good(), [secret]: secret, name: 5 });
    expect(JSON.stringify(r)).not.toContain(secret);
  });
});
