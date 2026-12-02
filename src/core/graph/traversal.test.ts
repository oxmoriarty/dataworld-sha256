import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Entity, Relationship } from '../model/types';
import { buildGraph } from './buildGraph';
import type { GraphIndex } from './graphIndex';
import { bfs, disruptionReach, flowRelationships, pathFromResult, shortestPath } from './traversal';

const ent = (key: string): Entity => ({
  key,
  type: 't',
  typeLabel: 'T',
  name: key,
  attributes: {},
});
const rel = (key: string, source: string, destination: string, type = 'flow'): Relationship => ({
  key,
  type,
  typeLabel: type,
  source,
  destination,
  attributes: {},
});

/** Builds an index from an edge list; edges are "src>dst" or "src>dst:type". Keys are r0, r1, ... */
function graph(keys: string[], edges: string[]): GraphIndex {
  const relationships = edges.map((e, i) => {
    const [pair = '', type] = e.split(':');
    const [s = '', d = ''] = pair.split('>');
    return rel(`r${String(i).padStart(2, '0')}`, s, d, type);
  });
  const built = buildGraph({ entities: keys.map(ent), relationships });
  if (!built.ok) throw new Error('invalid test graph');
  return built.value.index;
}

describe('bfs', () => {
  it('walks a chain with depths and parents', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>d']);
    const r = bfs(g, ['a']);
    expect(r.order).toEqual(['a', 'b', 'c', 'd']);
    expect([...r.depth]).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
    ]);
    expect(pathFromResult(r, 'd')).toEqual({
      entities: ['a', 'b', 'c', 'd'],
      relationships: ['r00', 'r01', 'r02'],
    });
  });

  it('handles a diamond, taking the lexicographically smallest parent chain', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>c', 'a>b', 'b>d', 'c>d']);
    const r = bfs(g, ['a']);
    expect(r.order).toEqual(['a', 'b', 'c', 'd']);
    expect(r.parent.get('d')).toEqual({ entity: 'b', relationship: 'r02' });
    expect(r.depth.get('d')).toBe(2);
    expect(pathFromResult(r, 'd')?.entities).toEqual(['a', 'b', 'd']);
    expect(shortestPath(g, 'a', 'd')).toEqual(pathFromResult(r, 'd'));
  });

  it('breaks ties by entity id when relationship order disagrees, over several levels', () => {
    // Relationship keys favour the c branch at every level; entity ids favour b.
    const g = graph(['a', 'b', 'c', 'd', 'e', 'f'], ['a>c', 'a>b', 'c>e', 'b>d', 'e>f', 'd>f']);
    expect(pathFromResult(bfs(g, ['a']), 'f')?.entities).toEqual(['a', 'b', 'd', 'f']);
  });

  it('picks the smallest relationship key for parallel edges', () => {
    const g = graph(['a', 'b'], ['a>b', 'a>b']);
    expect(pathFromResult(bfs(g, ['a']), 'b')?.relationships).toEqual(['r00']);
  });

  it('breaks multi-source ties by the smaller path', () => {
    const g = graph(['a', 'b', 'x'], ['b>x', 'a>x']);
    expect(pathFromResult(bfs(g, ['b', 'a']), 'x')?.entities).toEqual(['a', 'x']);
  });

  it('handles fan-out', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'a>c', 'a>d']);
    const r = bfs(g, ['a']);
    expect(r.order).toEqual(['a', 'b', 'c', 'd']);
    expect(r.depth.get('c')).toBe(1);
  });

  it('terminates on cycles and self-loops', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>a', 'b>b']);
    const r = bfs(g, ['b']);
    expect(r.order).toEqual(['b', 'c', 'a']);
  });

  it('leaves disconnected entities unreached', () => {
    const g = graph(['a', 'b', 'x', 'y'], ['a>b', 'x>y']);
    expect(bfs(g, ['a']).order).toEqual(['a', 'b']);
  });

  it('handles multiple sources in key order, duplicates, and unknown keys', () => {
    const g = graph(['a', 'b', 'c', 'd', 'e'], ['a>c', 'b>c', 'c>d', 'e>d']);
    const r = bfs(g, ['b', 'zz', 'a', 'b', 'aa']);
    expect(r.sources).toEqual(['a', 'b']);
    expect(r.unknownSources).toEqual(['aa', 'zz']);
    expect(r.order).toEqual(['a', 'b', 'c', 'd']);
    expect(r.parent.get('c')).toEqual({ entity: 'a', relationship: 'r00' });
    expect(r.depth.get('b')).toBe(0);
    expect(bfs(g, ['zz']).order).toEqual([]);
    expect(bfs(g, []).order).toEqual([]);
  });

  it('does not depend on source order', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>c', 'b>c', 'c>d']);
    expect(bfs(g, ['b', 'a'])).toEqual(bfs(g, ['a', 'b']));
  });

  it('honors the relationship predicate', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b:flow', 'b>c:other', 'a>d:other', 'd>c:flow']);
    const only = flowRelationships(['flow']);
    expect(bfs(g, ['a'], { filter: only }).order).toEqual(['a', 'b']);
    expect(bfs(g, ['a']).order).toEqual(['a', 'b', 'd', 'c']);
  });

  it('is deterministic across runs', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>c', 'a>b', 'b>d', 'c>d']);
    expect(bfs(g, ['a'])).toEqual(bfs(g, ['a']));
  });
});

describe('disruptionReach', () => {
  const flow = { filter: flowRelationships(['flow']) };

  it('separates disrupted from affected and lists affected relationships', () => {
    const g = graph(['a', 'b', 'c', 'd', 'e'], ['a>b', 'b>c', 'd>c', 'e>a', 'b>e:other']);
    const r = disruptionReach(g, ['b'], flow);
    expect(r.disrupted).toEqual(['b']);
    expect(r.affected).toEqual(['c']);
    expect(r.affectedRelationships).toEqual(['r01']);
    expect([...r.hops]).toEqual([['c', 1]]);
  });

  it('excludes other disrupted entities from affected, even through a cycle', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>a']);
    const r = disruptionReach(g, ['a', 'c'], flow);
    expect(r.disrupted).toEqual(['a', 'c']);
    expect(r.affected).toEqual(['b']);
    expect(r.affectedRelationships).toEqual(['r00', 'r01', 'r02']);
  });

  it('yields an empty affected set for a sink', () => {
    const g = graph(['a', 'b'], ['a>b']);
    const r = disruptionReach(g, ['b'], flow);
    expect(r.affected).toEqual([]);
    expect(r.affectedRelationships).toEqual([]);
  });

  it('reports unknown disrupted keys and is repeatable', () => {
    const g = graph(['a', 'b'], ['a>b']);
    const r = disruptionReach(g, ['a', 'nope'], flow);
    expect(r.unknownDisrupted).toEqual(['nope']);
    expect(disruptionReach(g, ['a', 'nope'], flow)).toEqual(r);
  });
});

describe('shortestPath', () => {
  it('finds a valid shortest path', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>d', 'a>d']);
    expect(shortestPath(g, 'a', 'd')).toEqual({ entities: ['a', 'd'], relationships: ['r03'] });
    expect(shortestPath(g, 'a', 'c')).toEqual({
      entities: ['a', 'b', 'c'],
      relationships: ['r00', 'r01'],
    });
  });

  it('returns null when unreachable or keys are unknown', () => {
    const g = graph(['a', 'b', 'c'], ['a>b']);
    expect(shortestPath(g, 'a', 'c')).toBeNull();
    expect(shortestPath(g, 'b', 'a')).toBeNull();
    expect(shortestPath(g, 'a', 'zz')).toBeNull();
    expect(shortestPath(g, 'zz', 'a')).toBeNull();
  });

  it('returns a single-entity path when source equals destination', () => {
    const g = graph(['a', 'b'], ['a>b', 'b>a']);
    expect(shortestPath(g, 'a', 'a')).toEqual({ entities: ['a'], relationships: [] });
  });

  it('breaks equal-length ties by smallest entity sequence', () => {
    // s>m>t, s>k>t, s>z>t, with edges listed so relationship order differs from key order.
    const g = graph(['s', 'm', 'k', 'z', 't'], ['s>z', 'z>t', 's>m', 'm>t', 's>k', 'k>t']);
    expect(shortestPath(g, 's', 't')?.entities).toEqual(['s', 'k', 't']);
  });

  it('breaks ties lexicographically on the whole sequence, not just the last hop', () => {
    // Paths s>a>y>t and s>b>x>t. Smallest sequence goes through a, although x < y.
    const g = graph(['s', 'a', 'b', 'x', 'y', 't'], ['s>a', 's>b', 'a>y', 'b>x', 'y>t', 'x>t']);
    expect(shortestPath(g, 's', 't')?.entities).toEqual(['s', 'a', 'y', 't']);
  });

  it('prefers the smallest relationship key between parallel edges', () => {
    const g = graph(['a', 'b'], ['a>b', 'a>b']);
    expect(shortestPath(g, 'a', 'b')?.relationships).toEqual(['r00']);
  });

  it('restricts to flow relationships and yields a valid path', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>d:other', 'a>b', 'b>c', 'c>d']);
    const flow = flowRelationships(['flow']);
    const p = shortestPath(g, 'a', 'd', { filter: flow });
    expect(p).toEqual({ entities: ['a', 'b', 'c', 'd'], relationships: ['r01', 'r02', 'r03'] });
    expect(shortestPath(g, 'a', 'd')?.entities).toEqual(['a', 'd']);
    if (!p) return;
    p.relationships.forEach((key, i) => {
      const r = g.relationships.get(key);
      expect(r?.source).toBe(p.entities[i]);
      expect(r?.destination).toBe(p.entities[i + 1]);
      expect(r && flow(r)).toBe(true);
    });
  });

  it('handles cycles', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>a', 'b>c', 'c>b']);
    expect(shortestPath(g, 'a', 'c')?.entities).toEqual(['a', 'b', 'c']);
  });
});

describe('immutability', () => {
  it('does not mutate the world or index', () => {
    const entities = ['a', 'b', 'c'].map(ent);
    const relationships = [rel('r1', 'a', 'b'), rel('r2', 'b', 'c')];
    const world = { entities, relationships };
    const before = JSON.stringify(world);
    const built = buildGraph(world);
    if (!built.ok) throw new Error('invalid');
    const { index } = built.value;
    const snap = JSON.stringify({
      k: index.entityKeys,
      o: [...index.out],
      i: [...index.in],
    });
    const sizes = [index.entities.size, index.relationships.size];
    bfs(index, ['a']);
    disruptionReach(index, ['a']);
    shortestPath(index, 'a', 'c');
    expect(JSON.stringify(world)).toBe(before);
    expect(JSON.stringify({ k: index.entityKeys, o: [...index.out], i: [...index.in] })).toBe(snap);
    expect([index.entities.size, index.relationships.size]).toEqual(sizes);
  });
});

describe('properties against a naive DFS oracle', () => {
  const KEYS = ['a', 'b', 'c', 'd', 'e', 'f'];
  const edgeArb = fc.tuple(
    fc.constantFrom(...KEYS),
    fc.constantFrom(...KEYS),
    fc.constantFrom('flow', 'other'),
  );
  const graphArb = fc.array(edgeArb, { maxLength: 14 });

  /** Independent reference: recursive-free DFS with a stack over a plain edge list. */
  function dfsReach(edges: [string, string, string][], starts: string[], flowOnly: boolean) {
    const seen = new Set<string>(starts);
    const stack = [...starts];
    while (stack.length > 0) {
      const at = stack.pop();
      for (const [s, d, t] of edges) {
        if (s !== at || (flowOnly && t !== 'flow') || seen.has(d)) continue;
        seen.add(d);
        stack.push(d);
      }
    }
    return [...seen].sort();
  }

  const build = (edges: [string, string, string][]) =>
    graph(
      KEYS,
      edges.map(([s, d, t]) => `${s}>${d}:${t}`),
    );

  it('matches reachability for multi-source, with and without the flow filter', () => {
    fc.assert(
      fc.property(
        graphArb,
        fc.array(fc.constantFrom(...KEYS), { maxLength: 3 }),
        fc.boolean(),
        (edges, starts, flowOnly) => {
          const g = build(edges);
          const filter = flowOnly ? flowRelationships(['flow']) : undefined;
          const got = bfs(g, starts, filter ? { filter } : {})
            .order.slice()
            .sort();
          expect(got).toEqual(dfsReach(edges, [...new Set(starts)], flowOnly));
        },
      ),
    );
  });

  type Edge = [string, string, string];
  const flowOk = (t: string, flowOnly: boolean) => !flowOnly || t === 'flow';

  /** Independent minimal hop count: Bellman-Ford style relaxation over the raw edge list. */
  function minHops(edges: Edge[], starts: string[], flowOnly: boolean) {
    const dist = new Map<string, number>(starts.map((k) => [k, 0]));
    KEYS.forEach(() => {
      for (const [s, d, t] of edges) {
        const ds = dist.get(s);
        if (ds === undefined || !flowOk(t, flowOnly)) continue;
        if (ds + 1 < (dist.get(d) ?? Infinity)) dist.set(d, ds + 1);
      }
    });
    return dist;
  }

  /** Index of relationship `i` as built by `graph` (r00, r01, ...). */
  const relKey = (i: number) => `r${String(i).padStart(2, '0')}`;

  const cmpSeq = (x: string[], y: string[]) => {
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      if (x[i] !== y[i]) return (x[i] ?? '') < (y[i] ?? '') ? -1 : 1;
    }
    return x.length - y.length;
  };

  /** Brute force: enumerate every minimal-length walk from any start to `to`, return the smallest. */
  function bestPath(edges: Edge[], starts: string[], to: string, flowOnly: boolean) {
    const dist = minHops(edges, starts, flowOnly);
    const len = dist.get(to);
    if (len === undefined) return null;
    let best: { entities: string[]; relationships: string[] } | null = null;
    const walk = (entities: string[], rels: string[]) => {
      if (rels.length === len) {
        if (entities.at(-1) !== to) return;
        const better =
          best === null ||
          cmpSeq(entities, best.entities) < 0 ||
          (cmpSeq(entities, best.entities) === 0 && cmpSeq(rels, best.relationships) < 0);
        if (better) best = { entities, relationships: rels };
        return;
      }
      const at = entities.at(-1);
      edges.forEach(([s, d, t], i) => {
        if (s === at && flowOk(t, flowOnly)) walk([...entities, d], [...rels, relKey(i)]);
      });
    };
    for (const s of new Set(starts)) walk([s], []);
    return best;
  }

  it('gives shortest paths that are valid, minimal against an edge-list relaxation, and consistent with reachability', () => {
    fc.assert(
      fc.property(
        graphArb,
        fc.constantFrom(...KEYS),
        fc.constantFrom(...KEYS),
        (edges, from, to) => {
          const g = build(edges);
          const p = shortestPath(g, from, to);
          const reachable = dfsReach(edges, [from], false).includes(to);
          expect(p !== null).toBe(reachable);
          if (!p) return;
          expect(p.entities[0]).toBe(from);
          expect(p.entities.at(-1)).toBe(to);
          p.relationships.forEach((key, i) => {
            const r = g.relationships.get(key);
            expect(r?.source).toBe(p.entities[i]);
            expect(r?.destination).toBe(p.entities[i + 1]);
          });
          expect(p.entities.length - 1).toBe(minHops(edges, [from], false).get(to));
        },
      ),
    );
  });

  it('shortestPath returns the smallest of all shortest paths, with and without the flow filter', () => {
    fc.assert(
      fc.property(
        graphArb,
        fc.constantFrom(...KEYS),
        fc.constantFrom(...KEYS),
        fc.boolean(),
        (edges, from, to, flowOnly) => {
          const g = build(edges);
          const filter = flowOnly ? flowRelationships(['flow']) : undefined;
          const got = shortestPath(g, from, to, filter ? { filter } : {});
          expect(got).toEqual(bestPath(edges, [from], to, flowOnly));
        },
      ),
    );
  });

  it('bfs parent paths are the smallest shortest paths from the nearest source', () => {
    fc.assert(
      fc.property(
        graphArb,
        fc.array(fc.constantFrom(...KEYS), { minLength: 1, maxLength: 3 }),
        fc.boolean(),
        (edges, starts, flowOnly) => {
          const g = build(edges);
          const filter = flowOnly ? flowRelationships(['flow']) : undefined;
          const result = bfs(g, starts, filter ? { filter } : {});
          for (const to of KEYS) {
            expect(pathFromResult(result, to)).toEqual(bestPath(edges, starts, to, flowOnly));
          }
        },
      ),
    );
  });

  it('disruptionReach matches a naive reference', () => {
    fc.assert(
      fc.property(
        graphArb,
        fc.array(fc.constantFrom(...KEYS), { maxLength: 3 }),
        fc.boolean(),
        (edges, starts, flowOnly) => {
          const g = build(edges);
          const filter = flowOnly ? flowRelationships(['flow']) : undefined;
          const got = disruptionReach(g, starts, filter ? { filter } : {});
          const disrupted = [...new Set(starts)].sort();
          const reached = dfsReach(edges, disrupted, flowOnly);
          const dist = minHops(edges, disrupted, flowOnly);
          const affected = reached.filter((k) => !disrupted.includes(k));
          expect(got.disrupted).toEqual(disrupted);
          expect(got.affected).toEqual(affected);
          expect(got.affectedRelationships).toEqual(
            edges
              .map(([s, , t], i) => ({ s, t, key: relKey(i) }))
              .filter((e) => reached.includes(e.s) && flowOk(e.t, flowOnly))
              .map((e) => e.key)
              .sort(),
          );
          expect([...got.hops].sort()).toEqual(affected.map((k) => [k, dist.get(k)]).sort());
        },
      ),
    );
  });
});
