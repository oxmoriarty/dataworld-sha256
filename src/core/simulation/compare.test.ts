import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph/buildGraph';
import type { GraphIndex } from '../graph/graphIndex';
import type { Entity, Relationship } from '../model/types';
import { compareScenario, computeScenarioResult } from './compare';
import { findAlternatives } from './alternatives';
import { propagate } from './propagate';

const FLOW = ['flow'];

const ent = (key: string): Entity => ({
  key,
  type: key.slice(0, 1),
  typeLabel: key.slice(0, 1),
  name: key,
  attributes: {},
});

/** Edges are "src>dst" or "src>dst:type"; relationship keys are r00, r01, ... */
function graph(keys: string[], edges: string[]): GraphIndex {
  const relationships: Relationship[] = edges.map((e, i) => {
    const [pair = '', type = 'flow'] = e.split(':');
    const [source = '', destination = ''] = pair.split('>');
    return {
      key: `r${String(i).padStart(2, '0')}`,
      type,
      typeLabel: type,
      source,
      destination,
      attributes: {},
    };
  });
  const built = buildGraph({ entities: keys.map(ent), relationships });
  if (!built.ok) throw new Error('invalid test graph');
  return built.value.index;
}

const diff = (g: GraphIndex, disrupted: string[]) =>
  compareScenario(g, propagate(g, disrupted, FLOW));
const changed = (d: ReturnType<typeof diff>) =>
  d.entitiesChangedState.map((c) => `${c.key}:${c.to}`);

describe('compareScenario fixtures', () => {
  it('chain a>b>c>d with b disrupted splits one component into two', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>d']);
    const d = diff(g, ['b']);
    expect(changed(d)).toEqual(['b:offline', 'c:affected', 'd:affected']);
    expect(d.entitiesChangedState.map((c) => c.from)).toEqual([
      'operational',
      'operational',
      'operational',
    ]);
    // Relationships with a disrupted or affected source: b>c (r01) and c>d (r02).
    expect(d.affectedRelationships).toEqual(['r01', 'r02']);
    expect(d.affectedRelationshipCount).toBe(2);
    // Source a reaches a,b,c,d (4). Without b only a is reached (1).
    expect(d.sourceReachable).toEqual({ before: 4, after: 1 });
    // One component before. Removing b leaves {a} and {c,d} (2).
    expect(d.weakComponents).toEqual({ before: 1, after: 2 });
  });

  it('diamond with one branch disrupted keeps the rest connected', () => {
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x']);
    const d = diff(g, ['s1']);
    expect(changed(d)).toEqual(['s1:offline', 'x:affected']);
    // Only s1>x (r02) has a disrupted or affected source with an outgoing relationship.
    expect(d.affectedRelationships).toEqual(['r02']);
    // Reach before: r,s1,s2,x = 4. After: r,s2,x = 3.
    expect(d.sourceReachable).toEqual({ before: 4, after: 3 });
    // Before 1. After {r,s2,x} stays connected = 1.
    expect(d.weakComponents).toEqual({ before: 1, after: 1 });
  });

  it('diamond with the shared root disrupted leaves nothing reachable', () => {
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x']);
    const d = diff(g, ['r']);
    expect(changed(d)).toEqual(['r:offline', 's1:affected', 's2:affected', 'x:affected']);
    expect(d.affectedRelationshipCount).toBe(4);
    // No remaining source: r was the only one. After = 0.
    expect(d.sourceReachable).toEqual({ before: 4, after: 0 });
    // After: {s1,x,s2} connected through x = 1.
    expect(d.weakComponents).toEqual({ before: 1, after: 1 });
  });

  it('cycle b<->c fed by a: only a stays reachable', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>b']);
    const d = diff(g, ['b']);
    expect(changed(d)).toEqual(['b:offline', 'c:affected']);
    // b>c (r01) and c>b (r02).
    expect(d.affectedRelationships).toEqual(['r01', 'r02']);
    expect(d.sourceReachable).toEqual({ before: 3, after: 1 });
    // After: {a} and {c} (2).
    expect(d.weakComponents).toEqual({ before: 1, after: 2 });
  });

  it('a pure cycle has no source, so nothing is reachable from a source', () => {
    const g = graph(['x', 'y'], ['x>y', 'y>x']);
    const d = diff(g, ['x']);
    expect(d.sourceReachable).toEqual({ before: 0, after: 0 });
    // After: {y} alone = 1.
    expect(d.weakComponents).toEqual({ before: 1, after: 1 });
  });

  it('disconnected a>b and c>d with a disrupted', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'c>d']);
    const d = diff(g, ['a']);
    expect(changed(d)).toEqual(['a:offline', 'b:affected']);
    // a>b (r00) has a disrupted source. c>d is untouched.
    expect(d.affectedRelationships).toEqual(['r00']);
    expect(d.affectedRelationshipCount).toBe(1);
    // Before: a,b,c,d = 4. After: c,d = 2.
    expect(d.sourceReachable).toEqual({ before: 4, after: 2 });
    // Before {a,b},{c,d} = 2. After {b},{c,d} = 2.
    expect(d.weakComponents).toEqual({ before: 2, after: 2 });
  });

  it('disrupted sink changes only itself', () => {
    const g = graph(['a', 'b'], ['a>b']);
    const d = diff(g, ['b']);
    expect(changed(d)).toEqual(['b:offline']);
    expect(d.affectedRelationships).toEqual([]);
    expect(d.sourceReachable).toEqual({ before: 2, after: 1 });
    expect(d.weakComponents).toEqual({ before: 1, after: 1 });
  });

  it('no disruption gives equal before and after and no changes', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>d']);
    const d = diff(g, []);
    expect(d.entitiesChangedState).toEqual([]);
    expect(d.affectedRelationshipCount).toBe(0);
    expect(d.sourceReachable).toEqual({ before: 4, after: 4 });
    expect(d.weakComponents).toEqual({ before: 1, after: 1 });
  });

  it('relationships of a non-flow type are ignored', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c:other']);
    const d = diff(g, ['a']);
    expect(changed(d)).toEqual(['a:offline', 'b:affected']);
    // Only a>b (r00) counts. b>c is not a flow relationship.
    expect(d.affectedRelationships).toEqual(['r00']);
    // Sources by flow: a and c. Before a,b,c = 3. After only c = 1.
    expect(d.sourceReachable).toEqual({ before: 3, after: 1 });
    // Flow components over all entities: {a,b},{c} = 2. After removing a: {b},{c} = 2.
    expect(d.weakComponents).toEqual({ before: 2, after: 2 });
  });

  it('an entity with no flow relationship is its own source and its own component', () => {
    const g = graph(['a', 'b', 'z'], ['a>b']);
    const d = diff(g, []);
    // Reach: a,b from a, plus z as its own source = 3. Components: {a,b},{z} = 2.
    expect(d.sourceReachable).toEqual({ before: 3, after: 3 });
    expect(d.weakComponents).toEqual({ before: 2, after: 2 });
    // Disrupting z removes its component: {a,b} = 1.
    expect(diff(g, ['z']).weakComponents).toEqual({ before: 2, after: 1 });
  });

  it('unknown and duplicate keys are ignored', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c']);
    const d = diff(g, ['nope', 'b', 'b']);
    expect(changed(d)).toEqual(['b:offline', 'c:affected']);
    expect(d.weakComponents).toEqual({ before: 1, after: 2 });
    expect(diff(g, ['nope'])).toEqual(diff(g, []));
  });

  it('does not mutate the index and is independent of input order', () => {
    const keys = ['a', 'b', 'c', 'd', 'e'];
    const edges = ['a>b', 'b>c', 'a>d', 'd>c', 'c>e'];
    const g1 = graph(keys, edges);
    const g2 = graph([...keys].reverse(), edges);
    const before = JSON.stringify([g1.entityKeys, g1.relationshipKeys]);
    const d1 = diff(g1, ['b', 'd']);
    expect(JSON.stringify([g1.entityKeys, g1.relationshipKeys])).toBe(before);
    expect(diff(g2, ['d', 'b'])).toEqual(d1);
    // Hand check: removing b,d leaves {a},{c,e} = 2. Reach after: a only = 1.
    expect(d1.weakComponents).toEqual({ before: 1, after: 2 });
    expect(d1.sourceReachable).toEqual({ before: 5, after: 1 });
  });
});

describe('computeScenarioResult', () => {
  it('composes propagation, alternatives and diff', () => {
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x']);
    const result = computeScenarioResult(g, ['s1'], FLOW);
    const p = propagate(g, ['s1'], FLOW);
    expect(result.propagation).toEqual(p);
    expect(result.alternatives).toEqual(findAlternatives(g, p));
    expect(result.diff).toEqual(compareScenario(g, p));
  });
});
