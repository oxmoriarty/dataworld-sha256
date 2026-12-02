import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layoutWorld, scenarioStyling, toFlow } from '../../../adapters/flow';
import { bfs, buildGraph, flowRelationships } from '../../../core/graph';
import { createAttributes, type Entity, type Relationship } from '../../../core/model';
import { computeScenarioResult } from '../../../core/simulation';
import { buildInspectorModel } from '../inspector/inspectorModel';

function readCsv(file: string): Record<string, string>[] {
  const text = readFileSync(new URL(`../../../data/sample/${file}`, import.meta.url), 'utf8');
  const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
  const cols = (header ?? '').split(',');
  return rows.map((row) => {
    const cells = row.split(',');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}
const slug = (label: string): string => label.toLowerCase().replace(/\s+/g, '_');
const col = (row: Record<string, string>, name: string): string => row[name] ?? '';

const sampleEntities: Entity[] = readCsv('entities.csv').map((row) => ({
  key: col(row, 'id'),
  type: slug(col(row, 'type')),
  typeLabel: col(row, 'type'),
  name: col(row, 'name'),
  attributes: createAttributes({}),
}));
const sampleRelationships: Relationship[] = readCsv('relationships.csv').map((row) => ({
  key: col(row, 'relationship id'),
  type: slug(col(row, 'relationship type')),
  typeLabel: col(row, 'relationship type'),
  source: col(row, 'source id'),
  destination: col(row, 'destination id'),
  attributes: createAttributes({}),
}));

const ent = (key: string): Entity => ({
  key,
  type: 't',
  typeLabel: 'T',
  name: key,
  attributes: {},
});
const rel = (
  key: string,
  source: string,
  destination: string,
  type = 'supplies',
): Relationship => ({
  key,
  type,
  typeLabel: type,
  source,
  destination,
  attributes: {},
});

interface Case {
  readonly name: string;
  readonly entities: Entity[];
  readonly relationships: Relationship[];
  readonly disrupted: string[];
  readonly flow: string[];
}

const SMALL: Case = {
  name: 'small fixture',
  // s1 -> d -> x -> y, s2 -> y, d -> z, and one relationship of a type that is not followed.
  entities: ['s1', 's2', 'd', 'x', 'y', 'z', 'q'].map(ent),
  relationships: [
    rel('r1', 's1', 'd'),
    rel('r2', 'd', 'x'),
    rel('r3', 'x', 'y'),
    rel('r4', 's2', 'y'),
    rel('r5', 'd', 'z'),
    rel('r6', 'd', 'q', 'other'),
  ],
  disrupted: ['d'],
  flow: ['supplies'],
};
const SAMPLE: Case = {
  name: 'sample bs-02',
  entities: sampleEntities,
  relationships: sampleRelationships,
  disrupted: ['bs-02'],
  flow: [...new Set(sampleRelationships.map((r) => r.type))].sort(),
};

describe.each([SMALL, SAMPLE])('Explorer scenario on $name', (c) => {
  const world = { entities: c.entities, relationships: c.relationships };
  const built = buildGraph(world);
  if (!built.ok) throw new Error('bad graph');
  const index = built.value.index;
  const result = computeScenarioResult(index, c.disrupted, c.flow);
  const styling = scenarioStyling(result);

  it('styled node and edge sets equal the result sets', () => {
    const layout = layoutWorld(world);
    if (!layout.ok) throw new Error('layout');
    const flow = toFlow(world, null, { ...emptyView() }, styling, layout.value);
    if (!flow.ok) throw new Error('flow');
    const of = (state: string) =>
      flow.value.nodes
        .filter((n) => n.data.scenarioState === state)
        .map((n) => n.id)
        .sort();
    expect(of('disrupted')).toEqual([...result.propagation.disrupted].sort());
    expect([...of('affected'), ...of('retains')].sort()).toEqual(
      [...result.propagation.affected].sort(),
    );
    expect(of('retains')).toEqual(
      [...result.alternatives.retainsUpstreamPath]
        .filter(([, v]) => v)
        .map(([k]) => k)
        .sort(),
    );
    expect(
      flow.value.edges
        .filter((e) => e.data.scenarioAffected === true)
        .map((e) => e.id)
        .sort(),
    ).toEqual([...result.propagation.affectedRelationships].sort());
    expect(flow.value.nodes.every((n) => n.data.scenarioState !== undefined)).toBe(true);
  });

  it('does not change positions, and baseline has no scenario data', () => {
    const layout = layoutWorld(world);
    if (!layout.ok) throw new Error('layout');
    const base = toFlow(world, null, emptyView(), null, layout.value);
    const styled = toFlow(world, null, emptyView(), styling, layout.value);
    if (!base.ok || !styled.ok) throw new Error('flow');
    expect(styled.value.nodes.map((n) => n.position)).toEqual(
      base.value.nodes.map((n) => n.position),
    );
    expect(base.value.nodes.some((n) => 'scenarioState' in n.data)).toBe(false);
    expect(base.value.edges.some((e) => 'scenarioAffected' in e.data)).toBe(false);
  });

  it('gives each affected entity a valid shortest path that starts at a disrupted entity', () => {
    const isFlow = flowRelationships(c.flow);
    for (const key of result.propagation.affected) {
      const m = buildInspectorModel(index, key, result);
      const s = m?.scenario;
      expect(s?.role).toBe('affected');
      const keys = s?.pathKeys ?? [];
      expect(result.propagation.disrupted).toContain(keys[0]);
      expect(keys.at(-1)).toBe(key);
      expect(s?.hops).toBe(keys.length - 1);
      const path = result.propagation.paths.get(key);
      expect(path?.entities).toEqual(keys);
      path?.relationships.forEach((rk, i) => {
        const r = index.relationships.get(rk);
        expect(r && isFlow(r)).toBe(true);
        expect([r?.source, r?.destination]).toEqual([keys[i], keys[i + 1]]);
      });
      // No other disrupted entity reaches this one in fewer hops.
      const shortest = Math.min(
        ...result.propagation.disrupted.map(
          (d) => bfs(index, [d], { filter: isFlow }).depth.get(key) ?? Infinity,
        ),
      );
      expect(s?.hops).toBe(shortest);
      expect(s?.disrupting.map((d) => d.key)).toContain(keys[0]);
    }
  });

  it('reports disrupted and unaffected roles', () => {
    for (const d of result.propagation.disrupted) {
      expect(buildInspectorModel(index, d, result)?.scenario?.role).toBe('disrupted');
    }
    const outside = c.entities.find(
      (e) => !styling.disrupted.has(e.key) && !styling.affected.has(e.key),
    );
    if (outside)
      expect(buildInspectorModel(index, outside.key, result)?.scenario?.role).toBe('unaffected');
    expect(buildInspectorModel(index, c.disrupted[0] ?? '')?.scenario).toBeNull();
  });
});

function emptyView() {
  return {
    hiddenEntityTypes: new Set<string>(),
    hiddenRelationshipTypes: new Set<string>(),
    selectedEntityKey: null,
    selectedRelationshipKey: null,
  };
}

describe('small fixture facts', () => {
  const built = buildGraph({ entities: SMALL.entities, relationships: SMALL.relationships });
  if (!built.ok) throw new Error('bad graph');
  const result = computeScenarioResult(built.value.index, ['d'], ['supplies']);
  const styling = scenarioStyling(result);
  it('separates affected from retains-path', () => {
    expect([...styling.affected].sort()).toEqual(['x', 'y', 'z']);
    expect([...styling.retains]).toEqual(['y']);
    expect([...styling.affectedEdges].sort()).toEqual(['r2', 'r3', 'r5']);
  });
  it('names the disrupting entity and path for y', () => {
    const s = buildInspectorModel(built.value.index, 'y', result)?.scenario;
    expect(s?.pathKeys).toEqual(['d', 'x', 'y']);
    expect(s?.disrupting.map((d) => d.key)).toEqual(['d']);
    expect(s?.retainsPath).toBe(true);
  });
});

describe('sample bs-02 counts', () => {
  it('has 15 affected entities and 22 affected relationships', () => {
    const built = buildGraph({ entities: sampleEntities, relationships: sampleRelationships });
    if (!built.ok) throw new Error('bad graph');
    const result = computeScenarioResult(built.value.index, ['bs-02'], SAMPLE.flow);
    expect(result.propagation.affected).toHaveLength(15);
    expect(result.propagation.affectedRelationships).toHaveLength(22);
  });
});
