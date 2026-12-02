import { describe, expect, it } from 'vitest';
import type { Entity, Relationship } from '../../core/model/types';
import {
  EMPTY_VIEW_STATE,
  countTypes,
  hasHiddenTypes,
  resetFilters,
  toFlow,
  toggleEntityType,
  toggleRelationshipType,
} from './index';

const ent = (key: string, type: string, typeLabel = type): Entity => ({
  key,
  type,
  typeLabel,
  name: key,
  attributes: {},
});
const rel = (key: string, source: string, destination: string, type: string): Relationship => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  source,
  destination,
  attributes: {},
});
const world = {
  entities: [
    ent('a', 'site', 'Site'),
    ent('b', 'person', 'Person'),
    ent('c', 'site', 'Site'),
    ent('d', 'person', 'Person'),
  ],
  relationships: [
    rel('r1', 'a', 'b', 'knows'),
    rel('r2', 'b', 'c', 'owns'),
    rel('r3', 'c', 'd', 'knows'),
  ],
};
const flow = (view = EMPTY_VIEW_STATE) => {
  const r = toFlow(world, null, view, null);
  if (!r.ok) throw new Error('expected ok');
  return r.value;
};

describe('countTypes', () => {
  it('counts totals per type, ordered by label', () => {
    const c = countTypes(world);
    expect(c.entityTypes).toEqual([
      { type: 'person', label: 'Person', count: 2 },
      { type: 'site', label: 'Site', count: 2 },
    ]);
    expect(c.relationshipTypes).toEqual([
      { type: 'knows', label: 'KNOWS', count: 2 },
      { type: 'owns', label: 'OWNS', count: 1 },
    ]);
  });
});

describe('filter view state', () => {
  it('toggles on and off without mutating the input', () => {
    const v1 = toggleEntityType(EMPTY_VIEW_STATE, 'site');
    expect([...v1.hiddenEntityTypes]).toEqual(['site']);
    expect(EMPTY_VIEW_STATE.hiddenEntityTypes.size).toBe(0);
    expect(toggleEntityType(v1, 'site').hiddenEntityTypes.size).toBe(0);
    const v2 = toggleRelationshipType(EMPTY_VIEW_STATE, 'owns');
    expect([...v2.hiddenRelationshipTypes]).toEqual(['owns']);
  });

  it('hiding an entity type removes its nodes and every touching edge', () => {
    const g = flow(toggleEntityType(EMPTY_VIEW_STATE, 'person'));
    expect(g.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(g.edges).toEqual([]);
  });

  it('hiding a relationship type removes those edges and keeps all nodes', () => {
    const g = flow(toggleRelationshipType(EMPTY_VIEW_STATE, 'knows'));
    expect(g.nodes).toHaveLength(4);
    expect(g.edges.map((e) => e.id)).toEqual(['r2']);
  });

  it('keeps node positions identical when filtering', () => {
    const full = flow();
    const hidden = flow(toggleEntityType(EMPTY_VIEW_STATE, 'person'));
    for (const n of hidden.nodes) {
      expect(n.position).toEqual(full.nodes.find((f) => f.id === n.id)?.position);
    }
  });

  it('resets to show everything', () => {
    let v = toggleEntityType(EMPTY_VIEW_STATE, 'person');
    v = toggleRelationshipType(v, 'owns');
    expect(hasHiddenTypes(v)).toBe(true);
    const r = resetFilters(v);
    expect(hasHiddenTypes(r)).toBe(false);
    expect(flow(r)).toEqual(flow());
    expect(resetFilters(EMPTY_VIEW_STATE)).toBe(EMPTY_VIEW_STATE);
  });
});
