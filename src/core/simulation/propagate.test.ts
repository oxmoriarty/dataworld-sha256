import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph/buildGraph';
import type { GraphIndex } from '../graph/graphIndex';
import type { Entity, Relationship, World } from '../model/types';
import { propagate } from './propagate';

const FLOW = ['flow'];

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

function parse(
  keys: string[],
  edges: string[],
): { entities: Entity[]; relationships: Relationship[] } {
  const relationships = edges.map((e, i) => {
    const [pair = '', type] = e.split(':');
    const [s = '', d = ''] = pair.split('>');
    return rel(`r${String(i).padStart(2, '0')}`, s, d, type);
  });
  return { entities: keys.map(ent), relationships };
}

/** Edges are "src>dst" or "src>dst:type"; relationship keys are r00, r01, ... */
function graph(keys: string[], edges: string[]): GraphIndex {
  const built = buildGraph(parse(keys, edges));
  if (!built.ok) throw new Error('invalid test graph');
  return built.value.index;
}

describe('propagate fixtures', () => {
  it('chain: hops, paths and relationships', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>d']);
    const r = propagate(g, ['b'], FLOW);
    expect(r.disrupted).toEqual(['b']);
    expect(r.affected).toEqual(['c', 'd']);
    expect(r.noAffected).toBe(false);
    expect([...r.hops]).toEqual([
      ['c', 1],
      ['d', 2],
    ]);
    expect(r.paths.get('d')).toEqual({ entities: ['b', 'c', 'd'], relationships: ['r01', 'r02'] });
    expect(r.paths.get('c')).toEqual({ entities: ['b', 'c'], relationships: ['r01'] });
    expect(r.affectedRelationships).toEqual(['r01', 'r02']);
    expect(r.flowTypes).toEqual(FLOW);
  });

  it('diamond: one shortest path per entity, smallest chain on a tie', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>c', 'a>b', 'b>d', 'c>d']);
    const r = propagate(g, ['a'], FLOW);
    expect(r.affected).toEqual(['b', 'c', 'd']);
    expect(r.hops.get('d')).toBe(2);
    expect(r.paths.get('d')).toEqual({ entities: ['a', 'b', 'd'], relationships: ['r01', 'r02'] });
    expect(r.affectedRelationships).toEqual(['r00', 'r01', 'r02', 'r03']);
  });

  it('fan-out reaches every leaf at one hop', () => {
    const g = graph(['a', 'x', 'y', 'z'], ['a>z', 'a>y', 'a>x']);
    const r = propagate(g, ['a'], FLOW);
    expect(r.affected).toEqual(['x', 'y', 'z']);
    expect([...r.hops.values()]).toEqual([1, 1, 1]);
  });

  it('cycle terminates and does not list a disrupted entity as affected', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>a']);
    const r = propagate(g, ['a'], FLOW);
    expect(r.affected).toEqual(['b', 'c']);
    expect(r.hops.get('c')).toBe(2);
    expect(r.paths.has('a')).toBe(false);
    expect(r.affectedRelationships).toEqual(['r00', 'r01', 'r02']);
  });

  it('disconnected entities are not affected', () => {
    const g = graph(['a', 'b', 'x', 'y'], ['a>b', 'x>y']);
    const r = propagate(g, ['a'], FLOW);
    expect(r.affected).toEqual(['b']);
    expect(r.affectedRelationships).toEqual(['r00']);
  });

  it('sink: empty affected set, flag set, no relationships', () => {
    const g = graph(['a', 'b'], ['a>b']);
    const r = propagate(g, ['b'], FLOW);
    expect(r.disrupted).toEqual(['b']);
    expect(r.affected).toEqual([]);
    expect(r.noAffected).toBe(true);
    expect(r.hops.size).toBe(0);
    expect(r.paths.size).toBe(0);
    expect(r.affectedRelationships).toEqual([]);
  });

  it('a disrupted entity reached from another disrupted entity stays disrupted, not affected', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c']);
    const r = propagate(g, ['a', 'b'], FLOW);
    expect(r.disrupted).toEqual(['a', 'b']);
    expect(r.affected).toEqual(['c']);
    expect(r.paths.get('c')?.entities).toEqual(['b', 'c']);
  });

  it('empty graph and empty input', () => {
    const empty = graph([], []);
    const r = propagate(empty, ['a'], FLOW);
    expect(r.unknownDisrupted).toEqual(['a']);
    expect(r.noAffected).toBe(true);
    const g = graph(['a', 'b'], ['a>b']);
    const none = propagate(g, [], FLOW);
    expect(none.disrupted).toEqual([]);
    expect(none.noAffected).toBe(true);
  });

  it('ignores duplicates and reports unknown keys', () => {
    const g = graph(['a', 'b'], ['a>b']);
    const r = propagate(g, ['a', 'zz', 'a', 'yy', 'zz', '__proto__'], FLOW);
    expect(r.disrupted).toEqual(['a']);
    expect(r.unknownDisrupted).toEqual(['__proto__', 'yy', 'zz']);
    expect(r.affected).toEqual(['b']);
  });

  it('only follows the given flow types (toggle)', () => {
    const g = graph(['a', 'b', 'c'], ['a>b:flow', 'b>c:audits']);
    const flowOnly = propagate(g, ['a'], ['flow']);
    expect(flowOnly.affected).toEqual(['b']);
    expect(flowOnly.affectedRelationships).toEqual(['r00']);
    const both = propagate(g, ['a'], ['flow', 'audits']);
    expect(both.affected).toEqual(['b', 'c']);
    expect(both.affectedRelationships).toEqual(['r00', 'r01']);
    expect(propagate(g, ['a'], []).noAffected).toBe(true);
  });
});

describe('propagate tie-breaks (R-6.3 AC2)', () => {
  it('multi-source: equal-length paths from different sources pick the smallest source chain', () => {
    // b and a both reach d in one hop; the path starting at the smaller key a wins.
    const g = graph(['a', 'b', 'd'], ['b>d', 'a>d']);
    const r = propagate(g, ['b', 'a'], FLOW);
    expect(r.paths.get('d')).toEqual({ entities: ['a', 'd'], relationships: ['r01'] });
  });

  it('equal-length alternatives pick the smallest intermediate entity', () => {
    const g = graph(['s', 'm', 'n', 't'], ['s>n', 's>m', 'n>t', 'm>t']);
    const r = propagate(g, ['s'], FLOW);
    expect(r.paths.get('t')?.entities).toEqual(['s', 'm', 't']);
  });

  it('a shorter path beats a lexicographically smaller longer one', () => {
    const g = graph(['a', 'b', 'c', 'z'], ['a>b', 'b>c', 'c>z', 'a>z']);
    const r = propagate(g, ['a'], FLOW);
    expect(r.paths.get('z')?.entities).toEqual(['a', 'z']);
    expect(r.hops.get('z')).toBe(1);
  });

  it('parallel relationships pick the smallest relationship key', () => {
    const g = graph(['a', 'b'], ['a>b:flow', 'a>b:flow2']);
    const r = propagate(g, ['a'], ['flow', 'flow2']);
    expect(r.paths.get('b')?.relationships).toEqual(['r00']);
  });

  it('prefers the nearest disrupted entity over a smaller but farther one', () => {
    const g = graph(['a', 'b', 'c', 'd'], ['a>b', 'b>c', 'c>d']);
    const r = propagate(g, ['a', 'c'], FLOW);
    expect(r.paths.get('d')?.entities).toEqual(['c', 'd']);
    expect(r.hops.get('d')).toBe(1);
  });
});

describe('propagate does not change the world', () => {
  it('leaves the world deeply equal after a run and after reset (result discarded)', () => {
    const { entities, relationships } = parse(['a', 'b', 'c'], ['a>b', 'b>c:audits', 'a>c']);
    const world: World = {
      id: 'w',
      name: 'W',
      sourceLabel: 's',
      isSynthetic: true,
      schemaVersion: 1,
      flowTypes: ['flow'],
      entities,
      relationships,
      createdAt: 1,
      revision: 1,
    };
    const before = structuredClone(world);
    const built = buildGraph({ entities: world.entities, relationships: world.relationships });
    if (!built.ok) throw new Error('invalid test graph');
    let result: ReturnType<typeof propagate> | undefined = propagate(
      built.value.index,
      ['a'],
      world.flowTypes,
    );
    expect(result.affected).toEqual(['b', 'c']);
    expect(world).toEqual(before);
    result = undefined; // reset: the result is simply dropped
    expect(result).toBeUndefined();
    expect(world).toEqual(before);
    // The same input gives the same output after reset.
    expect(propagate(built.value.index, ['a'], world.flowTypes).affected).toEqual(['b', 'c']);
    expect(world).toEqual(before);
  });
});

/** Independent oracle: plain forward reachability and shortest distances over the raw edges. */
function oracle(
  relationships: readonly Relationship[],
  sources: readonly string[],
  flow: readonly string[],
): Map<string, number> {
  const dist = new Map<string, number>(sources.map((s) => [s, 0]));
  let frontier = [...dist.keys()];
  for (let d = 1; frontier.length > 0; d++) {
    const next: string[] = [];
    for (const r of relationships) {
      if (flow.includes(r.type) && frontier.includes(r.source) && !dist.has(r.destination)) {
        dist.set(r.destination, d);
        next.push(r.destination);
      }
    }
    frontier = next;
  }
  return dist;
}

const KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const edgeArb = fc.record({
  s: fc.constantFrom(...KEYS),
  d: fc.constantFrom(...KEYS),
  type: fc.constantFrom('flow', 'audits'),
});

describe('propagate properties', () => {
  it('matches the oracle and returns valid, flow-only, shortest paths', () => {
    fc.assert(
      fc.property(
        fc.array(edgeArb, { maxLength: 30 }),
        fc.array(fc.constantFrom(...KEYS, 'unknown1', 'unknown2'), { maxLength: 5 }),
        (edges, picked) => {
          const relationships = edges.map((e, i) =>
            rel(`r${String(i).padStart(3, '0')}`, e.s, e.d, e.type),
          );
          const built = buildGraph({ entities: KEYS.map(ent), relationships });
          if (!built.ok) return;
          const valid = [...new Set(picked.filter((k) => KEYS.includes(k)))].sort();
          const r = propagate(built.value.index, picked, FLOW);
          const dist = oracle(relationships, valid, FLOW);
          const expected = [...dist.keys()].filter((k) => !valid.includes(k)).sort();
          expect(r.disrupted).toEqual(valid);
          expect(r.affected).toEqual(expected);
          expect(r.noAffected).toBe(expected.length === 0);
          expect(r.unknownDisrupted.every((k) => !KEYS.includes(k))).toBe(true);
          const reached = new Set(dist.keys());
          const expectedRels = relationships
            .filter((x) => x.type === 'flow' && reached.has(x.source))
            .map((x) => x.key)
            .sort();
          expect(r.affectedRelationships).toEqual(expectedRels);
          for (const key of r.affected) {
            const hops = r.hops.get(key);
            const path = r.paths.get(key);
            expect(hops).toBe(dist.get(key));
            expect(path).toBeDefined();
            if (!path) continue;
            expect(valid).toContain(path.entities[0]);
            expect(path.entities.at(-1)).toBe(key);
            expect(path.relationships.length).toBe(hops);
            expect(path.entities.length).toBe((hops ?? 0) + 1);
            path.relationships.forEach((rk, i) => {
              const x = relationships.find((q) => q.key === rk);
              expect(x?.type).toBe('flow');
              expect(x?.source).toBe(path.entities[i]);
              expect(x?.destination).toBe(path.entities[i + 1]);
            });
          }
        },
      ),
    );
  });

  it('is deterministic under permutation of the disrupted keys and the edge order', () => {
    fc.assert(
      fc.property(
        fc.array(edgeArb, { maxLength: 30 }),
        fc.shuffledSubarray(KEYS, { minLength: 1 }),
        fc.nat(),
        (edges, picked, seed) => {
          const relationships = edges.map((e, i) =>
            rel(`r${String(i).padStart(3, '0')}`, e.s, e.d, e.type),
          );
          const rotated = [
            ...relationships.slice(seed % (relationships.length || 1)),
            ...relationships.slice(0, seed % (relationships.length || 1)),
          ];
          const a = buildGraph({ entities: KEYS.map(ent), relationships });
          const b = buildGraph({ entities: [...KEYS].reverse().map(ent), relationships: rotated });
          if (!a.ok || !b.ok) return;
          const ra = propagate(a.value.index, picked, FLOW);
          const rb = propagate(b.value.index, [...picked].reverse(), FLOW);
          expect(rb.affected).toEqual(ra.affected);
          expect(rb.affectedRelationships).toEqual(ra.affectedRelationships);
          expect([...rb.hops]).toEqual([...ra.hops]);
          expect([...rb.paths]).toEqual([...ra.paths]);
        },
      ),
    );
  });
});
