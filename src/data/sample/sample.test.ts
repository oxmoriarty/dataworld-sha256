import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../core/graph';
import { createAttributes, parseWorld, serializeWorld } from '../../core/model';
import type { Entity, Relationship, World } from '../../core/model';

/** Test-only CSV reader. The sample files contain no quotes or embedded commas. */
function readCsv(file: string): Record<string, string>[] {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
  const cols = (header ?? '').split(',');
  return rows.map((row) => {
    const cells = row.split(',');
    expect(cells).toHaveLength(cols.length);
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}

const slug = (label: string): string => label.toLowerCase().replace(/\s+/g, '_');
const col = (row: Record<string, string>, name: string): string => row[name] ?? '';

const entityRows = readCsv('entities.csv');
const relationshipRows = readCsv('relationships.csv');

const entities: Entity[] = entityRows.map((row) => {
  const attributes: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!['id', 'type', 'name', 'description'].includes(k)) attributes[k] = v;
  }
  return {
    key: col(row, 'id'),
    type: slug(col(row, 'type')),
    typeLabel: col(row, 'type'),
    name: col(row, 'name'),
    description: col(row, 'description'),
    attributes: createAttributes(attributes),
  };
});
const relationships: Relationship[] = relationshipRows.map((row) => {
  const attributes: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!['source id', 'destination id', 'relationship type', 'relationship id'].includes(k)) {
      attributes[k] = v;
    }
  }
  return {
    key: col(row, 'relationship id'),
    type: slug(col(row, 'relationship type')),
    typeLabel: col(row, 'relationship type'),
    source: col(row, 'source id'),
    destination: col(row, 'destination id'),
    attributes: createAttributes(attributes),
  };
});

const world: World = {
  id: 'sample-smartphone-supply-chain',
  name: 'Synthetic demo data: smartphone supply chain',
  description: 'Synthetic demo data. Fictional entities, not real operations.',
  sourceLabel: 'Synthetic demo data',
  isSynthetic: true,
  schemaVersion: 1,
  flowTypes: ['goods'],
  entities,
  relationships,
  createdAt: 0,
  revision: 1,
};

const ENTITY_TYPES = [
  'raw_material_supplier',
  'component_manufacturer',
  'display_supplier',
  'battery_supplier',
  'processor_supplier',
  'camera_module_supplier',
  'assembly_facility',
  'warehouse',
  'distribution_centre',
  'retail_destination',
  'product',
];
const RELATIONSHIP_TYPES = [
  'supplies',
  'manufactures',
  'assembles',
  'stores',
  'distributes',
  'delivers',
];
const PART_SUPPLIERS = [
  'display_supplier',
  'battery_supplier',
  'processor_supplier',
  'camera_module_supplier',
];
const ALLOWED: ReadonlySet<string> = new Set([
  ...['component_manufacturer', ...PART_SUPPLIERS].map(
    (d) => `raw_material_supplier|supplies|${d}`,
  ),
  ...['component_manufacturer', ...PART_SUPPLIERS].map((s) => `${s}|supplies|assembly_facility`),
  'component_manufacturer|manufactures|product',
  'assembly_facility|assembles|product',
  'assembly_facility|delivers|warehouse',
  'warehouse|stores|product',
  'warehouse|distributes|distribution_centre',
  'distribution_centre|delivers|retail_destination',
]);

const DENYLIST = [
  'apple',
  'iphone',
  'ipad',
  'samsung',
  'galaxy',
  'google',
  'pixel',
  'huawei',
  'xiaomi',
  'oppo',
  'vivo',
  'oneplus',
  'sony',
  'nokia',
  'motorola',
  'lenovo',
  'lg',
  'tsmc',
  'qualcomm',
  'snapdragon',
  'mediatek',
  'intel',
  'nvidia',
  'amd',
  'arm',
  'foxconn',
  'pegatron',
  'wistron',
  'flex',
  'jabil',
  'panasonic',
  'catl',
  'byd',
  'sk hynix',
  'micron',
  'corning',
  'gorilla',
  'amazon',
  'walmart',
  'target',
  'costco',
  'best buy',
  'fedex',
  'ups',
  'dhl',
  'maersk',
  'tesla',
  'microsoft',
  'dell',
  'hp',
  'ibm',
  'asus',
  'acer',
  'honor',
  'realme',
  'zte',
  'blackberry',
  'nintendo',
  'canon',
  'nikon',
  'bosch',
  'siemens',
  'toshiba',
  'hitachi',
  'sharp',
  'kyocera',
  'murata',
  'tdk',
  'omnivision',
  'boe',
  'tcl',
  'largan',
  'broadcom',
  'skyworks',
  'zeiss',
  'leica',
  'luxshare',
  'goertek',
  'sunny optical',
  'verizon',
  'vodafone',
  'tesco',
  'lg display',
];

function inEdges(key: string): Relationship[] {
  return relationships.filter((r) => r.destination === key);
}
const typeOf = new Map(entities.map((e) => [e.key, e.type]));

describe('sample dataset (R-1.3, R-2.7)', () => {
  it('has the expected counts', () => {
    expect(entities).toHaveLength(45);
    expect(relationships).toHaveLength(75);
    const count = (t: string) => entities.filter((e) => e.type === t).length;
    expect(Object.fromEntries(ENTITY_TYPES.map((t) => [t, count(t)]))).toEqual({
      raw_material_supplier: 6,
      component_manufacturer: 6,
      display_supplier: 3,
      battery_supplier: 3,
      processor_supplier: 3,
      camera_module_supplier: 3,
      assembly_facility: 3,
      warehouse: 3,
      distribution_centre: 4,
      retail_destination: 8,
      product: 3,
    });
    expect(entities.every((e) => ENTITY_TYPES.includes(e.type))).toBe(true);
    const relCount = (t: string) => relationships.filter((r) => r.type === t).length;
    expect(Object.fromEntries(RELATIONSHIP_TYPES.map((t) => [t, relCount(t)]))).toEqual({
      supplies: 46,
      manufactures: 3,
      assembles: 5,
      stores: 4,
      distributes: 5,
      delivers: 12,
    });
    expect(entities.length).toBeGreaterThanOrEqual(40);
    expect(entities.length).toBeLessThanOrEqual(60);
    expect(relationships.length).toBeGreaterThanOrEqual(60);
  });

  it('has unique keys, no dangling references and no orphans', () => {
    expect(new Set(entities.map((e) => e.key)).size).toBe(entities.length);
    expect(new Set(relationships.map((r) => r.key)).size).toBe(relationships.length);
    const keys = new Set(entities.map((e) => e.key));
    for (const r of relationships) {
      expect(keys.has(r.source)).toBe(true);
      expect(keys.has(r.destination)).toBe(true);
    }
    const touched = new Set(relationships.flatMap((r) => [r.source, r.destination]));
    expect(entities.filter((e) => !touched.has(e.key))).toEqual([]);
  });

  it('uses only allowed type pairs', () => {
    for (const r of relationships) {
      const pair = `${typeOf.get(r.source) ?? '?'}|${r.type}|${typeOf.get(r.destination) ?? '?'}`;
      expect(ALLOWED.has(pair), pair).toBe(true);
    }
  });

  it('is labelled synthetic and avoids brand names', () => {
    expect(world.name).toContain('Synthetic demo data');
    for (const row of [...entityRows, ...relationshipRows]) {
      expect(col(row, 'data_label')).toBe('Synthetic demo data');
    }
    const readme = readFileSync(new URL('README.md', import.meta.url), 'utf8');
    expect(readme).toContain('Synthetic demo data');
    const texts = [
      ...entities.map((e) => `${e.name} ${e.description ?? ''}`),
      ...entities.map((e) => e.typeLabel),
    ];
    texts.push(readFileSync(new URL('README.md', import.meta.url), 'utf8'));
    texts.push(
      ...relationshipRows.flatMap((r) => [col(r, 'source id'), col(r, 'destination id')]),
      ...relationshipRows.map((r) => col(r, 'relationship type')),
    );
    for (const text of texts) {
      const words = text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .join(' ');
      for (const brand of DENYLIST) {
        expect(` ${words} `.includes(` ${brand} `), `${brand} in ${text}`).toBe(false);
      }
    }
    for (const file of ['entities.csv', 'relationships.csv', 'README.md']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toContain('\u2014');
    }
  });

  it('documents every allowed type pair in the README', () => {
    const readme = readFileSync(new URL('README.md', import.meta.url), 'utf8').toLowerCase();
    for (const rel of RELATIONSHIP_TYPES) expect(readme).toContain(`| ${rel}`);
    for (const t of ENTITY_TYPES) expect(readme).toContain(t.replace(/_/g, ' '));
  });

  it('contains the designed conditions with hand-computed paths', () => {
    // Two alternative suppliers of one component maker.
    expect(
      inEdges('cm-02')
        .map((r) => r.source)
        .sort(),
    ).toEqual(['rm-03', 'rm-04']);
    // Single source: ps-03 is the only processor supplier into af-02.
    expect(
      inEdges('af-02')
        .filter((r) => typeOf.get(r.source) === 'processor_supplier')
        .map((r) => r.source),
    ).toEqual(['ps-03']);
    // Single source (design.md section 6): cs-01 is the only camera module supplier of
    // af-01 and of af-02, while af-03 has two (cs-02, cs-03).
    const cameraSources = (af: string) =>
      inEdges(af)
        .filter((r) => typeOf.get(r.source) === 'camera_module_supplier')
        .map((r) => r.source)
        .sort();
    expect(cameraSources('af-01')).toEqual(['cs-01']);
    expect(cameraSources('af-02')).toEqual(['cs-01']);
    expect(cameraSources('af-03')).toEqual(['cs-02', 'cs-03']);
    // One assembly facility fed by several suppliers of the same type.
    expect(
      inEdges('af-01')
        .filter((r) => typeOf.get(r.source) === 'battery_supplier')
        .map((r) => r.source)
        .sort(),
    ).toEqual(['bs-01', 'bs-02']);
    // A path of 5 edges exists and none from rm-01 to rd-01 is shorter.
    const path = ['rm-01', 'ds-01', 'af-01', 'wh-01', 'dc-01', 'rd-01'];
    for (let i = 0; i + 1 < path.length; i++) {
      expect(relationships.some((r) => r.source === path[i] && r.destination === path[i + 1])).toBe(
        true,
      );
    }
    const built = buildGraph(world);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const dist = new Map<string, number>([['rm-01', 0]]);
    const queue = ['rm-01'];
    for (const k of queue) {
      for (const r of built.value.index.out.get(k) ?? []) {
        if (!dist.has(r.destination)) {
          dist.set(r.destination, (dist.get(k) ?? 0) + 1);
          queue.push(r.destination);
        }
      }
    }
    expect(dist.get('rd-01')).toBe(5);
  });

  it('gives hand-computed outcomes for several disruptions', () => {
    const built = buildGraph(world);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const index = built.value.index;
    // Test-local forward BFS: every entity reachable downstream of the disabled one.
    const downstream = (start: string): string[] => {
      const seen = new Set<string>([start]);
      const queue = [start];
      for (const k of queue) {
        for (const r of index.out.get(k) ?? []) {
          if (!seen.has(r.destination)) {
            seen.add(r.destination);
            queue.push(r.destination);
          }
        }
      }
      seen.delete(start);
      return [...seen].sort();
    };
    // Assembly facilities left with no supplier of the disabled entity's type.
    const starved = (disabled: string): string[] => {
      const type = typeOf.get(disabled);
      return entities
        .filter((e) => e.type === 'assembly_facility')
        .filter((af) => {
          const same = inEdges(af.key).filter((r) => typeOf.get(r.source) === type);
          return (
            same.some((r) => r.source === disabled) && same.every((r) => r.source === disabled)
          );
        })
        .map((e) => e.key)
        .sort();
    };
    const retail = (...n: number[]) => n.map((i) => `rd-0${String(i)}`);

    // bs-02 feeds af-01 and af-02. af-01 keeps bs-01, af-02 has no other battery supplier.
    // af-01 reaches pr-01, pr-02, wh-01, wh-02; wh-01 reaches dc-01, dc-02; wh-02 reaches dc-02, dc-03.
    // dc-01..03 reach rd-01..06. af-03 and its chain are untouched.
    const viaAf1AndAf2 = [
      'af-01',
      'af-02',
      'dc-01',
      'dc-02',
      'dc-03',
      'pr-01',
      'pr-02',
      'wh-01',
      'wh-02',
      ...retail(1, 2, 3, 4, 5, 6),
    ].sort();
    expect(downstream('bs-02')).toEqual(viaAf1AndAf2);
    expect(starved('bs-02')).toEqual(['af-02']);
    // bs-01 feeds only af-01, which keeps bs-02, so nothing is starved.
    expect(starved('bs-01')).toEqual([]);

    // ps-03 feeds only af-02. af-02 reaches pr-01, pr-02, wh-02; wh-02 reaches dc-02, dc-03;
    // those reach rd-03..06.
    expect(downstream('ps-03')).toEqual(
      ['af-02', 'dc-02', 'dc-03', 'pr-01', 'pr-02', 'wh-02', ...retail(3, 4, 5, 6)].sort(),
    );
    expect(starved('ps-03')).toEqual(['af-02']);

    // cs-01 is the only camera supplier of af-01 and af-02, so both are starved and the
    // affected set equals the union of both facilities' downstream sets.
    expect(downstream('cs-01')).toEqual(viaAf1AndAf2);
    expect(starved('cs-01')).toEqual(['af-01', 'af-02']);

    // rm-06 feeds cm-06 (af-01, af-03) and all three camera suppliers (af-01, af-02, af-03),
    // so every facility, warehouse, distribution centre, product and retail outlet is affected.
    expect(downstream('rm-06')).toEqual(
      [
        'af-01',
        'af-02',
        'af-03',
        'cm-06',
        'cs-01',
        'cs-02',
        'cs-03',
        'dc-01',
        'dc-02',
        'dc-03',
        'dc-04',
        'pr-01',
        'pr-02',
        'pr-03',
        'wh-01',
        'wh-02',
        'wh-03',
        ...retail(1, 2, 3, 4, 5, 6, 7, 8),
      ].sort(),
    );

    // Products are leaves: disabling one affects nothing downstream.
    expect(downstream('pr-01')).toEqual([]);
  });

  it('builds and round-trips through the core model without warnings', () => {
    const built = buildGraph(world);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.warnings).toEqual([]);
    const text = serializeWorld(world);
    const parsed = parseWorld(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(serializeWorld(parsed.value)).toBe(text);
    expect(parsed.value.entities).toHaveLength(45);
  });
});
