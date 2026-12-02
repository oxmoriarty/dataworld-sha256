/**
 * Round trip (R-2.8 AC2): export a World, read the two files with the importer's CSV reader, map
 * with the header suggestions (attribute columns kept), validate, build, and compare. Only
 * import-time metadata (id, name, sourceLabel, flowTypes, createdAt, revision) is supplied by the
 * test and is not part of the files.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { exportWorldCsv } from '../../core/export';
import {
  buildWorld,
  normalizeId,
  normalizeText,
  normalizeType,
  suggestEntityMapping,
  suggestRelationshipMapping,
  type ImportTable,
} from '../../core/ingest';
import { createAttributes, deepEqual } from '../../core/model';
import type { Entity, Relationship, World } from '../../core/model/types';
import { parseCsvText } from './parseCsv';

const META = { id: 'w', name: 'W', sourceLabel: 'Test', isSynthetic: false, flowTypes: ['goods'] };

function readTable(text: string): ImportTable {
  const parsed = parseCsvText(text, { header: true, delimiter: ',' });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.table;
}

function withAttributes<M extends { readonly attributes: readonly number[] }>(
  suggestion: M,
  columns: number,
): M {
  const used = new Set<number>();
  for (const v of Object.values(suggestion) as unknown[]) if (typeof v === 'number') used.add(v);
  return {
    ...suggestion,
    attributes: Array.from({ length: columns }, (_, i) => i).filter((i) => !used.has(i)),
  };
}

function reimport(world: World): World {
  const { entitiesCsv, relationshipsCsv } = exportWorldCsv(world);
  const et = readTable(entitiesCsv);
  const rt = readTable(relationshipsCsv);
  const built = buildWorld({
    mode: 'A',
    entities: {
      table: et,
      mapping: withAttributes(suggestEntityMapping(et.headers), et.headers.length),
    },
    relationships: {
      table: rt,
      mapping: withAttributes(suggestRelationshipMapping(rt.headers), rt.headers.length),
    },
    options: { skipInvalid: false },
    metadata: { ...META, createdAt: 1, revision: 1 },
  });
  if (!built.ok) throw new Error(built.error.summary);
  return built.value.world;
}

const worldOf = (entities: Entity[], relationships: Relationship[]): World => ({
  ...META,
  schemaVersion: 1,
  entities,
  relationships,
  createdAt: 1,
  revision: 1,
});

describe('export then import', () => {
  it('reproduces a world with hostile text', () => {
    const attrs = (v: string) => createAttributes([['note', v]]);
    const entities: Entity[] = [
      '=1+1',
      "'=x",
      "''-1",
      '@a',
      'a,b',
      'q"q',
      'l1\nl2',
      'é ü 日本',
    ].map((v, i) => ({
      key: `e${String(i)}`,
      type: 'thing',
      typeLabel: 'Thing',
      name: v,
      description: v,
      attributes: attrs(v),
    }));
    const relationships: Relationship[] = [
      {
        key: '-rel',
        type: 'x',
        typeLabel: 'x',
        source: 'e0',
        destination: 'e1',
        attributes: attrs('+1'),
      },
    ];
    const w = worldOf(entities, relationships);
    expect(deepEqual(reimport(w), w)).toBe(true);
  });

  it('reproduces the sample files', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (n: string) => readFileSync(`src/data/sample/${n}.csv`, 'utf8');
    const et = readTable(read('entities'));
    const rt = readTable(read('relationships'));
    const first = buildWorld({
      mode: 'A',
      entities: {
        table: et,
        mapping: withAttributes(suggestEntityMapping(et.headers), et.headers.length),
      },
      relationships: {
        table: rt,
        mapping: withAttributes(suggestRelationshipMapping(rt.headers), rt.headers.length),
      },
      options: { skipInvalid: false },
      metadata: { ...META, createdAt: 1, revision: 1 },
    });
    expect(first.ok).toBe(true);
    if (first.ok) expect(deepEqual(reimport(first.value.world), first.value.world)).toBe(true);
  });

  it('keeps cells that only look similar unchanged on import', () => {
    const t = readTable("id,type\r\n'abc,'\r\n");
    expect(t.rows[0]?.cells).toEqual(["'abc", "'"]);
  });
});

const trigger = fc.constantFrom('', '=', '+', '-', '@', '\t', '\r', "'=", "''-", "'@", "'", 'x');
const body = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 10 }),
  fc.constantFrom('a,b', 'q"q', 'l1\nl2', 'cr\rcr', '日本語', 'é', '__proto__', 'constructor'),
);
const rawText = fc.tuple(trigger, body).map(([t, b]) => t + b);

const CORE_HEADERS = new Set([
  'id',
  'type',
  'name',
  'description',
  'source id',
  'destination id',
  'relationship type',
  'relationship id',
]);

// Values are built with the importer's own normalizers, so they are what an import produces.
const text = rawText.map((s) => normalizeText(s).value);
const ident = rawText.map((s) => normalizeId(s)).filter((s) => s !== '' && s.length <= 100);
const attrKey = ident.filter((k) => !CORE_HEADERS.has(k));

const attrKeys = fc.uniqueArray(attrKey, { maxLength: 3 });

const arbWorld = fc
  .record({
    entityIds: fc.uniqueArray(ident, { minLength: 1, maxLength: 5 }),
    eKeys: attrKeys,
    rKeys: attrKeys,
  })
  .chain(({ entityIds, eKeys, rKeys }) =>
    fc.record({
      entities: fc.tuple(
        ...entityIds.map((id) =>
          fc
            .record({
              type: ident,
              name: text,
              description: text,
              values: fc.array(text, { minLength: eKeys.length, maxLength: eKeys.length }),
            })
            .map((e): Entity => {
              const t = normalizeType(e.type);
              return {
                key: id,
                type: t.type,
                typeLabel: t.typeLabel,
                name: e.name === '' ? id : e.name,
                ...(e.description === '' ? {} : { description: e.description }),
                attributes: createAttributes(eKeys.map((k, i) => [k, e.values[i] ?? ''] as const)),
              };
            }),
        ),
      ),
      relationships: fc.array(
        fc.record({
          source: fc.constantFrom(...entityIds),
          destination: fc.constantFrom(...entityIds),
          type: ident,
          values: fc.array(text, { minLength: rKeys.length, maxLength: rKeys.length }),
        }),
        { maxLength: 6 },
      ),
      rKeys: fc.constant(rKeys),
    }),
  )
  .map(({ entities, relationships, rKeys }) => {
    const counts = new Map<string, number>();
    const rels = relationships.map((r): Relationship => {
      const t = normalizeType(r.type);
      const prefix = `rel:${r.source}|${t.type}|${r.destination}|`;
      const n = (counts.get(prefix) ?? 0) + 1;
      counts.set(prefix, n);
      return {
        key: `${prefix}${String(n)}`,
        type: t.type,
        typeLabel: t.typeLabel,
        source: r.source,
        destination: r.destination,
        attributes: createAttributes(rKeys.map((k, i) => [k, r.values[i] ?? ''] as const)),
      };
    });
    return worldOf(entities, rels);
  });

describe('export then import (property)', () => {
  it('rebuilds the same World for random valid Worlds', () => {
    fc.assert(
      fc.property(arbWorld, (w) => {
        expect(deepEqual(reimport(w), w)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
