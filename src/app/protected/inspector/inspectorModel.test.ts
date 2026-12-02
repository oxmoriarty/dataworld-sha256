import { describe, expect, it } from 'vitest';
import { buildGraph, degreeStats } from '../../../core/graph';
import type { Entity, Relationship } from '../../../core/model/types';
import { buildInspectorModel } from './inspectorModel';

const ent = (key: string, attributes: Record<string, string> = {}): Entity => ({
  key,
  type: 't',
  typeLabel: 'T',
  name: key.toUpperCase(),
  attributes,
});
const rel = (key: string, source: string, destination: string): Relationship => ({
  key,
  type: 'supplies',
  typeLabel: 'supplies',
  source,
  destination,
  attributes: {},
});

function index(entities: Entity[], relationships: Relationship[]) {
  const built = buildGraph({ entities, relationships });
  if (!built.ok) throw new Error('bad graph');
  return built.value.index;
}

describe('buildInspectorModel', () => {
  it('counts equal core in and out degree, self-loop once in each, self excluded from connected', () => {
    const idx = index(
      [ent('a'), ent('b'), ent('c')],
      [rel('r1', 'a', 'b'), rel('r2', 'a', 'b'), rel('r3', 'c', 'a'), rel('r4', 'a', 'a')],
    );
    for (const d of degreeStats(idx).entities) {
      const m = buildInspectorModel(idx, d.key);
      expect(m?.inDegree).toBe(d.inDegree);
      expect(m?.outDegree).toBe(d.outDegree);
      expect(m?.incoming.length).toBe(d.inDegree);
      expect(m?.outgoing.length).toBe(d.outDegree);
    }
    const a = buildInspectorModel(idx, 'a');
    expect(a?.inDegree).toBe(2);
    expect(a?.outDegree).toBe(3);
    expect(a?.connected.map((c) => c.key)).toEqual(['b', 'c']);
  });

  it('returns null for an unknown key and reads __proto__ attributes as data', () => {
    const attrs = Object.create(null) as Record<string, string>;
    attrs.__proto__ = 'x';
    const idx = index([ent('a', attrs)], []);
    expect(buildInspectorModel(idx, 'zz')).toBeNull();
    expect(buildInspectorModel(idx, 'a')?.attributes).toEqual([{ name: '__proto__', value: 'x' }]);
  });
});
