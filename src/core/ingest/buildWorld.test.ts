import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph';
import {
  createAttributes,
  serializeWorld,
  validateNewWorld,
  type Entity,
  type Relationship,
  type World,
} from '../model';
import { buildWorld, type BuildWorldInput, type WorldMetadata } from './buildWorld';
import type { EdgeMapping, EntityMapping, ImportTable, RelationshipMapping } from './mapping';

const META: WorldMetadata = {
  id: 'test-world',
  name: 'Test world',
  sourceLabel: 'Test source',
  isSynthetic: true,
  flowTypes: ['goods'],
  createdAt: 0,
  revision: 1,
};
const SKIP = { skipInvalid: true };
const BLOCK = { skipInvalid: false };

function table(headers: string[], rows: string[][]): ImportTable {
  return { headers, rows: rows.map((cells, i) => ({ row: 2 + i, cells })) };
}

const E_HEADERS = ['id', 'type', 'name', 'description', 'region'];
const E_MAP: EntityMapping = { id: 0, type: 1, name: 2, description: 3, attributes: [4] };
const R_HEADERS = ['source', 'destination', 'type', 'rid', 'note'];
const R_MAP: RelationshipMapping = { source: 0, destination: 1, type: 2, id: 3, attributes: [4] };
const B_HEADERS = ['from', 'to', 'from type', 'to type', 'from name', 'to name', 'kind', 'eid'];
const B_MAP: EdgeMapping = {
  source: 0,
  destination: 1,
  sourceType: 2,
  destinationType: 3,
  sourceName: 4,
  destinationName: 5,
  type: 6,
  id: 7,
  attributes: [],
};

function modeA(
  entities: string[][],
  relationships: string[][],
  options = BLOCK,
  eMap: EntityMapping = E_MAP,
  rMap: RelationshipMapping = R_MAP,
): BuildWorldInput {
  return {
    mode: 'A',
    entities: { table: table(E_HEADERS, entities), mapping: eMap },
    relationships: { table: table(R_HEADERS, relationships), mapping: rMap },
    options,
    metadata: META,
  };
}
function modeB(edges: string[][], options = BLOCK, mapping: EdgeMapping = B_MAP): BuildWorldInput {
  return { mode: 'B', edges: { table: table(B_HEADERS, edges), mapping }, options, metadata: META };
}

function built(input: BuildWorldInput) {
  const r = buildWorld(input);
  if (!r.ok) throw new Error(`expected a world, got ${r.error.issues.map((i) => i.code).join()}`);
  return r.value;
}

const ENTITIES = [
  ['s1', 'Supplier', 'Alpha', 'First supplier', 'north'],
  ['f1', 'Factory', 'Beta', '', ''],
  ['w1', 'Warehouse', 'Gamma', 'Stores goods', 'south'],
];
const RELS = [
  ['s1', 'f1', 'supplies', 'r1', 'x'],
  ['f1', 'w1', 'ships to', 'r2', ''],
];

describe('buildWorld Mode A', () => {
  it('builds a world with several entity and relationship types', () => {
    const { world, counts, issues } = built(modeA(ENTITIES, RELS));
    expect(world.id).toBe('test-world');
    expect(world.schemaVersion).toBe(1);
    expect(world.entities.map((e) => e.type).sort()).toEqual(['factory', 'supplier', 'warehouse']);
    expect(world.relationships.map((r) => [r.key, r.type, r.typeLabel])).toEqual([
      ['r1', 'supplies', 'supplies'],
      ['r2', 'ships_to', 'ships to'],
    ]);
    expect(counts.entities).toBe(3);
    expect(counts.relationships).toBe(2);
    expect(issues).toEqual([]);
  });

  it('keeps optional description and attributes only when present', () => {
    const { world } = built(modeA(ENTITIES, RELS));
    const byKey = (k: string): Entity => {
      const e = world.entities.find((x) => x.key === k);
      if (!e) throw new Error('missing');
      return e;
    };
    expect(byKey('s1').description).toBe('First supplier');
    expect('description' in byKey('f1')).toBe(false);
    expect(byKey('s1').attributes).toEqual({ region: 'north' });
    expect(world.relationships.find((r) => r.key === 'r1')?.attributes).toEqual({ note: 'x' });
  });

  it('works with only required fields mapped, using the id as name', () => {
    const eMap: EntityMapping = {
      id: 0,
      type: 1,
      name: null,
      description: null,
      attributes: [],
    };
    const rMap: RelationshipMapping = {
      source: 0,
      destination: 1,
      type: null,
      id: null,
      attributes: [],
    };
    const { world } = built(
      modeA(
        [
          ['a', '', '', '', ''],
          ['b', '', '', '', ''],
        ],
        [['a', 'b', '', '', '']],
        BLOCK,
        eMap,
        rMap,
      ),
    );
    expect(world.entities.map((e) => [e.key, e.name, e.type])).toEqual([
      ['a', 'a', 'unknown'],
      ['b', 'b', 'unknown'],
    ]);
    expect(world.relationships.map((r) => r.key)).toEqual(['rel:a|unknown|b|1']);
  });

  it('passes buildGraph and validateNewWorld', () => {
    const { world } = built(modeA(ENTITIES, RELS));
    expect(buildGraph(world).ok).toBe(true);
    expect(validateNewWorld(world).ok).toBe(true);
  });

  it('is deterministic and independent of row order in the canonical form (R-2.5 AC1)', () => {
    const a = built(modeA(ENTITIES, RELS)).world;
    const b = built(modeA(ENTITIES, RELS)).world;
    expect(serializeWorld(a)).toBe(serializeWorld(b));
    const shuffled = built(modeA([...ENTITIES].reverse(), [...RELS].reverse())).world;
    expect(serializeWorld(shuffled)).toBe(serializeWorld(a));
  });

  it('serializes the same World for every row order of mixed id-less and supplied-id duplicates', () => {
    const rows = [
      ['s1', 'f1', 't', '', 'x'],
      ['s1', 'f1', 't', '', 'x'],
      ['s1', 'f1', 't', 'r1', 'x'],
      ['s1', 'f1', 't', '', 'y'],
    ];
    const permute = (items: string[][]): string[][][] =>
      items.length <= 1
        ? [items]
        : items.flatMap((item, i) =>
            permute([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
          );
    const serialized = permute(rows).map((p) => serializeWorld(built(modeA(ENTITIES, p)).world));
    expect(new Set(serialized).size).toBe(1);
    const world = built(modeA(ENTITIES, rows)).world;
    expect(world.relationships.map((r) => r.key).sort()).toEqual(['r1', 'rel:s1|t|f1|1']);
  });

  it('generates deterministic relationship keys when no id is mapped', () => {
    const rMap: RelationshipMapping = {
      source: 0,
      destination: 1,
      type: 2,
      id: null,
      attributes: [4],
    };
    const rels = [
      ['s1', 'f1', 'supplies', '', 'a'],
      ['s1', 'f1', 'supplies', '', 'b'],
    ];
    const first = built(modeA(ENTITIES, rels, BLOCK, E_MAP, rMap));
    const second = built(modeA(ENTITIES, rels, BLOCK, E_MAP, rMap));
    expect(first.world.relationships.map((r) => r.key)).toEqual([
      'rel:s1|supplies|f1|1',
      'rel:s1|supplies|f1|2',
    ]);
    expect(serializeWorld(first.world)).toBe(serializeWorld(second.world));
    expect(first.warnings.some((w) => w.code === 'duplicate_relationship')).toBe(true);
    expect(first.issues.some((i) => i.code === 'duplicate_relationship')).toBe(true);
  });

  it('merges identical id-less relationship rows with a warning and a stable world', () => {
    const rMap: RelationshipMapping = {
      source: 0,
      destination: 1,
      type: 2,
      id: null,
      attributes: [4],
    };
    const rels = [
      ['s1', 'f1', 'supplies', '', 'a'],
      ['s1', 'f1', 'supplies', '', 'a'],
    ];
    const first = built(modeA(ENTITIES, rels, BLOCK, E_MAP, rMap));
    const second = built(modeA(ENTITIES, [...rels], BLOCK, E_MAP, rMap));
    expect(first.world.relationships.map((r) => r.key)).toEqual(['rel:s1|supplies|f1|1']);
    expect(first.issues.some((i) => i.code === 'identical_duplicate_merged')).toBe(true);
    expect(first.issues.some((i) => i.code === 'duplicate_relationship')).toBe(false);
    expect(serializeWorld(first.world)).toBe(serializeWorld(second.world));
  });

  it('propagates self-loop warnings', () => {
    const { world, warnings, issues } = built(modeA(ENTITIES, [['s1', 's1', 'loops', 'r9', '']]));
    expect(world.relationships).toHaveLength(1);
    expect(warnings.some((w) => w.code === 'self_loop')).toBe(true);
    expect(issues.some((i) => i.code === 'self_loop')).toBe(true);
  });

  it('reports isolated entities as graph warnings', () => {
    const { warnings } = built(modeA(ENTITIES, [['s1', 'f1', 'supplies', 'r1', '']]));
    expect(warnings).toContainEqual({ code: 'isolated_entity', keys: ['w1'] });
  });
});

describe('buildWorld empty and minimal datasets', () => {
  it('builds an empty world', () => {
    const { world, counts } = built(modeA([], []));
    expect(world.entities).toEqual([]);
    expect(world.relationships).toEqual([]);
    expect(counts.entities).toBe(0);
    expect(buildGraph(world).ok).toBe(true);
    expect(validateNewWorld(world).ok).toBe(true);
  });

  it('builds one entity and no relationships', () => {
    const { world, warnings } = built(modeA([ENTITIES[0] ?? []], []));
    expect(world.entities).toHaveLength(1);
    expect(warnings).toContainEqual({ code: 'isolated_entity', keys: ['s1'] });
  });

  it('builds two entities and one relationship', () => {
    const { world, warnings } = built(
      modeA(ENTITIES.slice(0, 2), [['s1', 'f1', 'supplies', 'r1', '']]),
    );
    expect(world.entities).toHaveLength(2);
    expect(world.relationships).toHaveLength(1);
    expect(warnings).toEqual([]);
  });

  it('builds an empty world from an empty Mode B table', () => {
    const { world } = built(modeB([]));
    expect(world.entities).toEqual([]);
    expect(world.relationships).toEqual([]);
  });
});

describe('buildWorld invalid mappings', () => {
  it('rejects a missing required field with no world', () => {
    const r = buildWorld(modeA(ENTITIES, RELS, BLOCK, { ...E_MAP, id: null }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.error.kind).toBe('validation');
    expect(r.error.issues.map((i) => i.code)).toContain('missing_required_field');
    expect(r.error.counts.entities).toBe(0);
  });

  it('rejects one column mapped to two required fields, even with skipInvalid', () => {
    const r = buildWorld(modeA(ENTITIES, RELS, SKIP, E_MAP, { ...R_MAP, destination: 0 }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.issues.map((i) => i.code)).toContain('column_shared_by_required_fields');
  });

  it('rejects an out-of-range column', () => {
    const r = buildWorld(modeA(ENTITIES, RELS, SKIP, { ...E_MAP, name: 99 }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.issues.map((i) => i.code)).toContain('column_out_of_range');
  });

  it('rejects an invalid Mode B mapping', () => {
    const r = buildWorld(
      modeB([['a', 'b', '', '', '', '', '', '']], SKIP, { ...B_MAP, source: null }),
    );
    expect(r.ok).toBe(false);
  });
});

describe('buildWorld unresolved references and duplicates', () => {
  const BAD = [...RELS, ['s1', 'ghost', 'supplies', 'r3', '']];

  it('returns no world for an unresolved reference without skipInvalid', () => {
    const r = buildWorld(modeA(ENTITIES, BAD));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.error.issues).toEqual([
      { field: 'relationships[row 4]', issue: 'unknown_entity' },
    ]);
    expect(r.error.issues.find((i) => i.code === 'unknown_entity')?.row).toBe(4);
    expect(r.error.counts.entities).toBe(0);
  });

  it('skips and counts the unresolved row with skipInvalid', () => {
    const { world, counts, issues } = built(modeA(ENTITIES, BAD, SKIP));
    expect(world.relationships.map((r) => r.key)).toEqual(['r1', 'r2']);
    expect(counts.skippedRelationshipRows).toBe(1);
    expect(counts.skippedRows).toBe(1);
    expect(issues.some((i) => i.code === 'unknown_entity')).toBe(true);
    expect(buildGraph(world).ok).toBe(true);
  });

  it('rejects conflicting duplicate entity ids', () => {
    const r = buildWorld(modeA([...ENTITIES, ['s1', 'Supplier', 'Different', '', '']], RELS));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.issues.map((i) => i.code)).toContain('duplicate_entity_conflict');
  });

  it('keeps the first of conflicting duplicate entities with skipInvalid', () => {
    const { world, counts } = built(
      modeA([...ENTITIES, ['s1', 'Supplier', 'Different', '', '']], RELS, SKIP),
    );
    expect(world.entities.find((e) => e.key === 's1')?.name).toBe('Alpha');
    expect(counts.skippedEntityRows).toBe(1);
  });

  it('merges identical duplicate entities and relationships with a warning', () => {
    const { world, counts, issues } = built(
      modeA([...ENTITIES, ENTITIES[0] ?? []], [...RELS, RELS[0] ?? []]),
    );
    expect(world.entities).toHaveLength(3);
    expect(world.relationships).toHaveLength(2);
    expect(counts.mergedRows).toBe(2);
    expect(issues.filter((i) => i.code === 'identical_duplicate_merged')).toHaveLength(2);
  });

  it('rejects a relationship id reused with different content', () => {
    const r = buildWorld(modeA(ENTITIES, [...RELS, ['w1', 's1', 'supplies', 'r1', '']]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.issues.map((i) => i.code)).toContain('duplicate_relationship_conflict');
  });

  it('rejects an over-long world name via validateNewWorld', () => {
    const r = buildWorld({
      ...modeA(ENTITIES, RELS),
      metadata: { ...META, name: 'x'.repeat(121) },
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.error.issues.some((i) => i.field === 'name')).toBe(true);
  });
});

describe('buildWorld entity name limit', () => {
  const LONG = 'n'.repeat(201);

  it('fails with a row issue in Mode A, and skips the row with skipInvalid', () => {
    const rows = [...ENTITIES, ['x1', 'Supplier', LONG, '', '']];
    const r = buildWorld(modeA(rows, RELS));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.error.issues).toEqual([{ field: 'entities[row 5]', issue: 'name_too_long' }]);
    const issue = r.error.issues.find((i) => i.code === 'name_too_long');
    expect(issue).toMatchObject({ row: 5, column: 'name' });

    const { world, counts } = built(modeA(rows, RELS, SKIP));
    expect(world.entities.map((e) => e.key)).toEqual(['s1', 'f1', 'w1']);
    expect(counts.skippedEntityRows).toBe(1);
    expect(validateNewWorld(world).ok).toBe(true);
  });

  it('reports the offending Mode B row and skips it with skipInvalid', () => {
    const edges = [
      ['s1', 'f1', 'Supplier', 'Factory', 'Alpha', 'Beta', 'supplies', 'r1'],
      ['f1', 'w1', 'Factory', 'Warehouse', 'Beta', LONG, 'ships to', 'r2'],
    ];
    const r = buildWorld(modeB(edges));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.error.issues).toEqual([{ field: 'edges[row 3]', issue: 'name_too_long' }]);

    const { world, counts } = built(modeB(edges, SKIP));
    expect(world.relationships.map((x) => x.key)).toEqual(['r1']);
    expect(counts.skippedRelationshipRows).toBe(1);
  });

  it('keeps the backstop: invalid metadata fails after validation with a clear summary', () => {
    const r = buildWorld({ ...modeA(ENTITIES, RELS), metadata: { ...META, name: LONG } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.summary).toBe('The world could not be built. Nothing was imported.');
    expect(r.error.counts.entities).toBe(0);
    expect(r.error.counts.relationships).toBe(0);
  });
});

describe('buildWorld Mode B', () => {
  const EDGES = [
    ['s1', 'f1', 'Supplier', 'Factory', 'Alpha', 'Beta', 'supplies', 'r1'],
    ['f1', 'w1', 'Factory', 'Warehouse', 'Beta', 'Gamma', 'ships to', 'r2'],
  ];

  it('derives entities and relationships', () => {
    const { world } = built(modeB(EDGES));
    expect(world.entities.map((e) => [e.key, e.type, e.typeLabel, e.name])).toEqual([
      ['s1', 'supplier', 'Supplier', 'Alpha'],
      ['f1', 'factory', 'Factory', 'Beta'],
      ['w1', 'warehouse', 'Warehouse', 'Gamma'],
    ]);
    expect(world.entities.every((e) => !('description' in e))).toBe(true);
    expect(world.entities.every((e) => Object.keys(e.attributes).length === 0)).toBe(true);
    expect(buildGraph(world).ok).toBe(true);
    expect(validateNewWorld(world).ok).toBe(true);
  });

  it('returns no world for a conflicting derived entity type unless rows are skipped', () => {
    const edges = [
      ...EDGES,
      ['s1', 'w1', 'Factory', 'Warehouse', 'Alpha', 'Gamma', 'supplies', 'r3'],
    ];
    expect(buildWorld(modeB(edges)).ok).toBe(false);
    const { world, counts } = built(modeB(edges, SKIP));
    expect(world.relationships).toHaveLength(2);
    expect(counts.skippedRelationshipRows).toBe(1);
  });

  it('matches Mode A for equivalent data expressible in both modes', () => {
    const a = built(
      modeA(
        [
          ['s1', 'Supplier', 'Alpha', '', ''],
          ['f1', 'Factory', 'Beta', '', ''],
          ['w1', 'Warehouse', 'Gamma', '', ''],
        ],
        RELS.map((r) => [r[0] ?? '', r[1] ?? '', r[2] ?? '', r[3] ?? '', '']),
        BLOCK,
        { ...E_MAP, description: null, attributes: [] },
        { ...R_MAP, attributes: [] },
      ),
    ).world;
    const b = built(modeB(EDGES)).world;
    expect(serializeWorld(b)).toBe(serializeWorld(a));
  });
});

describe('buildWorld with the sample dataset', () => {
  function readCsv(file: string): { headers: string[]; rows: string[][] } {
    const text = readFileSync(new URL(`../../data/sample/${file}`, import.meta.url), 'utf8');
    const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
    return { headers: (header ?? '').split(','), rows: rows.map((r) => r.split(',')) };
  }
  const ent = readCsv('entities.csv');
  const rel = readCsv('relationships.csv');
  const sampleMeta: WorldMetadata = {
    id: 'sample-smartphone-supply-chain',
    name: 'Synthetic demo data: smartphone supply chain',
    description: 'Synthetic demo data. Fictional entities, not real operations.',
    sourceLabel: 'Synthetic demo data',
    isSynthetic: true,
    flowTypes: ['goods'],
    createdAt: 0,
    revision: 1,
  };
  const entityMapping: EntityMapping = {
    id: 0,
    type: 1,
    name: 2,
    description: null,
    attributes: [],
  };
  const relMapping: RelationshipMapping = {
    source: 0,
    destination: 1,
    type: 2,
    id: 3,
    attributes: [4],
  };

  const slug = (label: string): string => label.toLowerCase().replace(/\s+/g, '_');

  it('Mode A and Mode B produce the same canonical World', () => {
    const a = built({
      mode: 'A',
      entities: { table: table(ent.headers, ent.rows), mapping: entityMapping },
      relationships: { table: table(rel.headers, rel.rows), mapping: relMapping },
      options: BLOCK,
      metadata: sampleMeta,
    });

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
    const edgeRows = rel.rows.map((r) => {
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
    const b = built({
      mode: 'B',
      edges: { table: table(edgeHeaders, edgeRows), mapping: edgeMapping },
      options: BLOCK,
      metadata: sampleMeta,
    });

    expect(a.world.entities).toHaveLength(ent.rows.length);
    expect(a.world.relationships).toHaveLength(rel.rows.length);
    expect(serializeWorld(b.world)).toBe(serializeWorld(a.world));
    expect(buildGraph(a.world).ok).toBe(true);
    expect(buildGraph(b.world).ok).toBe(true);
    expect(validateNewWorld(a.world).ok).toBe(true);
  });

  it('Mode A with all columns mapped equals the hand-built sample World', () => {
    const full: EntityMapping = { id: 0, type: 1, name: 2, description: 3, attributes: [4] };
    const a = built({
      mode: 'A',
      entities: { table: table(ent.headers, ent.rows), mapping: full },
      relationships: { table: table(rel.headers, rel.rows), mapping: relMapping },
      options: BLOCK,
      metadata: sampleMeta,
    });
    const entities: Entity[] = ent.rows.map((r) => ({
      key: r[0] ?? '',
      type: slug(r[1] ?? ''),
      typeLabel: r[1] ?? '',
      name: r[2] ?? '',
      description: r[3] ?? '',
      attributes: createAttributes({ data_label: r[4] ?? '' }),
    }));
    const relationships: Relationship[] = rel.rows.map((r) => ({
      key: r[3] ?? '',
      type: slug(r[2] ?? ''),
      typeLabel: r[2] ?? '',
      source: r[0] ?? '',
      destination: r[1] ?? '',
      attributes: createAttributes({ data_label: r[4] ?? '' }),
    }));
    const expected: World = {
      ...sampleMeta,
      schemaVersion: 1,
      entities,
      relationships,
    };
    expect(serializeWorld(a.world)).toBe(serializeWorld(expected));
  });
});
