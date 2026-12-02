import { describe, expect, it } from 'vitest';
import type { Entity, Relationship } from '../model/types';
import { buildGraph } from './buildGraph';
import type { GraphIndex } from './graphIndex';
import {
  degreeStats,
  findCycle,
  incomingNeighbours,
  neighbours,
  outgoingNeighbours,
  subgraphByRelationshipTypes,
  topologicalLayers,
  weakComponents,
} from './structure';

const ent = (key: string): Entity => ({
  key,
  type: 't',
  typeLabel: 'T',
  name: key,
  attributes: {},
});
const rel = (key: string, source: string, destination: string, type: string): Relationship => ({
  key,
  type,
  typeLabel: type,
  source,
  destination,
  attributes: {},
});

/** Edges are "src>dst" or "src>dst:type" (default type "flow"). Keys are r00, r01, ... */
function graph(keys: string[], edges: string[]): GraphIndex {
  const relationships = edges.map((e, i) => {
    const [pair = '', type = 'flow'] = e.split(':');
    const [s = '', d = ''] = pair.split('>');
    return rel(`r${String(i).padStart(2, '0')}`, s, d, type);
  });
  const built = buildGraph({ entities: keys.map(ent), relationships });
  if (!built.ok) throw new Error('invalid test graph');
  return built.value.index;
}

describe('neighbours', () => {
  const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'a>b', 'c>a', 'a>d', 'b>a']);

  it('lists outgoing, incoming and general neighbours, sorted and distinct', () => {
    expect(outgoingNeighbours(g, 'a')).toEqual(['b', 'd']);
    expect(incomingNeighbours(g, 'a')).toEqual(['b', 'c']);
    expect(neighbours(g, 'a')).toEqual(['b', 'c', 'd']);
    expect(neighbours(g, 'a', 'both')).toEqual(['b', 'c', 'd']);
  });

  it('prevents duplicates from parallel and antiparallel relationships', () => {
    expect(neighbours(g, 'b')).toEqual(['a']);
  });

  it('makes a self-loop entity its own neighbour once, in every direction', () => {
    const s = graph(['a', 'b'], ['a>a', 'a>b']);
    expect(outgoingNeighbours(s, 'a')).toEqual(['a', 'b']);
    expect(incomingNeighbours(s, 'a')).toEqual(['a']);
    expect(neighbours(s, 'a')).toEqual(['a', 'b']);
  });

  it('returns empty for isolated and unknown entities', () => {
    const i = graph(['x'], []);
    expect(neighbours(i, 'x')).toEqual([]);
    expect(neighbours(i, 'nope')).toEqual([]);
  });
});

describe('subgraphByRelationshipTypes', () => {
  const g = graph(['a', 'b', 'c', 'd', 'e'], ['a>b:flow', 'b>c:link', 'c>d:flow', 'a>c:link']);

  it('keeps only matching relationships and their endpoints', () => {
    const s = subgraphByRelationshipTypes(g, ['flow']);
    expect(s.relationshipKeys).toEqual(['r00', 'r02']);
    expect(s.entityKeys).toEqual(['a', 'b', 'c', 'd']);
    expect(s.out.get('a')?.map((r) => r.key)).toEqual(['r00']);
    expect(s.in.get('c')).toEqual([]);
    expect(s.in.get('d')?.map((r) => r.key)).toEqual(['r02']);
    expect(s.entities.has('e')).toBe(false);
  });

  it('supports several types at once', () => {
    const s = subgraphByRelationshipTypes(g, ['link', 'flow']);
    expect(s.relationshipKeys).toEqual(['r00', 'r01', 'r02', 'r03']);
    expect(s.entityKeys).toEqual(['a', 'b', 'c', 'd']);
  });

  it('gives an empty index for an empty filter or only unknown types', () => {
    for (const types of [[], ['nope']]) {
      const s = subgraphByRelationshipTypes(g, types);
      expect(s.entityKeys).toEqual([]);
      expect(s.relationshipKeys).toEqual([]);
      expect(s.out.size).toBe(0);
    }
  });

  it('ignores unknown types alongside known ones', () => {
    expect(subgraphByRelationshipTypes(g, ['nope', 'link']).relationshipKeys).toEqual([
      'r01',
      'r03',
    ]);
  });

  it('leaves the original index unchanged', () => {
    const before = JSON.stringify([...g.out]);
    const keys = [...g.entityKeys];
    subgraphByRelationshipTypes(g, ['flow']);
    expect(JSON.stringify([...g.out])).toBe(before);
    expect(g.entityKeys).toEqual(keys);
    expect(g.relationshipKeys).toHaveLength(4);
  });
});

describe('weakComponents', () => {
  it('ignores direction and orders components by smallest key', () => {
    const g = graph(['a', 'b', 'c', 'd', 'e', 'f'], ['b>a', 'c>b', 'f>e']);
    expect(weakComponents(g)).toEqual([['a', 'b', 'c'], ['d'], ['e', 'f']]);
  });

  it('treats isolated entities and self-loops as single components', () => {
    expect(weakComponents(graph(['a', 'b'], ['b>b']))).toEqual([['a'], ['b']]);
  });

  it('handles an empty graph', () => {
    expect(weakComponents(graph([], []))).toEqual([]);
  });
});

describe('findCycle', () => {
  it('reports no cycle in a DAG, including disconnected parts', () => {
    expect(findCycle(graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'a>c']))).toEqual({
      hasCycle: false,
      cycle: [],
    });
  });

  it('finds a cycle', () => {
    expect(findCycle(graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>a']))).toEqual({
      hasCycle: true,
      cycle: ['a', 'b', 'c'],
    });
  });

  it('finds a cycle not reachable from the first root, in a disconnected graph', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'c>d', 'd>c']);
    expect(findCycle(g)).toEqual({ hasCycle: true, cycle: ['c', 'd'] });
  });

  it('reports the cycle only, not the tail leading into it', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>b']);
    expect(findCycle(g).cycle).toEqual(['b', 'c']);
  });

  it('counts a self-loop as a cycle', () => {
    expect(findCycle(graph(['a', 'b'], ['b>b']))).toEqual({ hasCycle: true, cycle: ['b'] });
  });

  it('is not fooled by a diamond', () => {
    expect(findCycle(graph(['a', 'b', 'c', 'd'], ['a>b', 'a>c', 'b>d', 'c>d'])).hasCycle).toBe(
      false,
    );
  });

  it('handles an empty graph', () => {
    expect(findCycle(graph([], [])).hasCycle).toBe(false);
  });

  it('terminates on a large cycle and a large chain without recursion', () => {
    const n = 20000;
    const keys = Array.from({ length: n }, (_, i) => `n${String(i).padStart(6, '0')}`);
    const chain = keys.slice(1).map((k, i) => `${keys[i] ?? ''}>${k}`);
    expect(findCycle(graph(keys, chain)).hasCycle).toBe(false);
    const ring = [...chain, `${keys[n - 1] ?? ''}>${keys[0] ?? ''}`];
    const r = findCycle(graph(keys, ring));
    expect(r.hasCycle).toBe(true);
    expect(r.cycle).toHaveLength(n);
  });
});

describe('topologicalLayers', () => {
  it('layers a chain', () => {
    expect(topologicalLayers(graph(['a', 'b', 'c'], ['a>b', 'b>c']))).toEqual({
      acyclic: true,
      layers: [['a'], ['b'], ['c']],
    });
  });

  it('puts several entities in one sorted layer and uses the deepest predecessor', () => {
    const g = graph(['a', 'b', 'c', 'd', 'e'], ['a>c', 'b>c', 'a>d', 'c>d', 'a>e']);
    expect(topologicalLayers(g)).toEqual({
      acyclic: true,
      layers: [['a', 'b'], ['c', 'e'], ['d']],
    });
  });

  it('puts isolated entities in layer 0 and counts parallel edges', () => {
    const g = graph(['a', 'b', 'z'], ['a>b', 'a>b']);
    expect(topologicalLayers(g)).toEqual({ acyclic: true, layers: [['a', 'z'], ['b']] });
  });

  it('returns no layers for a cyclic graph, listing blocked entities', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>b', 'c>d']);
    expect(topologicalLayers(g)).toEqual({ acyclic: false, blocked: ['b', 'c', 'd'] });
  });

  it('treats a self-loop as cyclic', () => {
    expect(topologicalLayers(graph(['a'], ['a>a']))).toEqual({ acyclic: false, blocked: ['a'] });
  });

  it('handles an empty graph', () => {
    expect(topologicalLayers(graph([], []))).toEqual({ acyclic: true, layers: [] });
  });
});

describe('degreeStats', () => {
  it('computes degrees and aggregates for a disconnected graph with an isolated entity', () => {
    const g = graph(['a', 'b', 'c', 'z'], ['a>b', 'a>c']);
    const s = degreeStats(g);
    expect(s.entities).toEqual([
      { key: 'a', inDegree: 0, outDegree: 2, totalDegree: 2 },
      { key: 'b', inDegree: 1, outDegree: 0, totalDegree: 1 },
      { key: 'c', inDegree: 1, outDegree: 0, totalDegree: 1 },
      { key: 'z', inDegree: 0, outDegree: 0, totalDegree: 0 },
    ]);
    expect(s.inDegree).toEqual({ min: 0, max: 1, mean: 0.5 });
    expect(s.outDegree).toEqual({ min: 0, max: 2, mean: 0.5 });
    expect(s.totalDegree).toEqual({ min: 0, max: 2, mean: 1 });
  });

  it('counts a self-loop once in and once out, so twice in total', () => {
    const s = degreeStats(graph(['a'], ['a>a']));
    expect(s.entities).toEqual([{ key: 'a', inDegree: 1, outDegree: 1, totalDegree: 2 }]);
  });

  it('counts parallel relationships separately', () => {
    expect(degreeStats(graph(['a', 'b'], ['a>b', 'a>b'])).entities[1]?.inDegree).toBe(2);
  });

  it('reports null aggregates for an empty graph', () => {
    expect(degreeStats(graph([], []))).toEqual({
      entities: [],
      inDegree: null,
      outDegree: null,
      totalDegree: null,
    });
  });
});

describe('determinism and immutability', () => {
  it('gives the same results regardless of input order, and does not mutate the index', () => {
    const edges = ['c>a', 'a>b', 'b>d', 'c>d'];
    const g1 = graph(['a', 'b', 'c', 'd'], edges);
    const g2 = graph(['d', 'c', 'b', 'a'], edges);
    const run = (g: GraphIndex): unknown => [
      weakComponents(g),
      findCycle(g),
      topologicalLayers(g),
      degreeStats(g),
      neighbours(g, 'a'),
    ];
    const snapshot = JSON.stringify([...g1.out, ...g1.in, g1.entityKeys, g1.relationshipKeys]);
    expect(run(g1)).toEqual(run(g2));
    expect(JSON.stringify([...g1.out, ...g1.in, g1.entityKeys, g1.relationshipKeys])).toBe(
      snapshot,
    );
  });
});
