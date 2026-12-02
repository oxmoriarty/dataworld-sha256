import { describe, expect, it } from 'vitest';
import type { Entity, Relationship } from '../../core/model/types';
import { EMPTY_VIEW_STATE, layoutWorld, toFlow, type FlowGraph, type FlowViewState } from './index';

const ent = (key: string, type = 'site'): Entity => ({
  key,
  type,
  typeLabel: type,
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
const world = (entities: Entity[], relationships: Relationship[]) => ({ entities, relationships });
const view = (v: Partial<FlowViewState>): FlowViewState => ({ ...EMPTY_VIEW_STATE, ...v });
const run = (
  w: ReturnType<typeof world>,
  o = null as null | { positions: Record<string, [number, number]> },
  v = EMPTY_VIEW_STATE,
): FlowGraph => {
  const r = toFlow(w, o, v, null);
  if (!r.ok) throw new Error('expected ok');
  return r.value;
};

const dag = () =>
  world(
    [ent('d'), ent('a'), ent('c', 'hub'), ent('b', 'hub')],
    [rel('r3', 'c', 'd', 'ships'), rel('r1', 'a', 'b'), rel('r2', 'b', 'c')],
  );

describe('toFlow', () => {
  it('emits one node per entity and one edge per relationship, id ordered', () => {
    const g = run(dag());
    expect(g.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(g.edges.map((e) => e.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('is deterministic and independent of input order', () => {
    const w = dag();
    const shuffled = world([...w.entities].reverse(), [...w.relationships].reverse());
    expect(run(shuffled)).toEqual(run(w));
    expect(run(w)).toEqual(run(w));
  });

  it('lays a DAG out left to right', () => {
    const g = run(dag());
    const x = (id: string) => g.nodes.find((n) => n.id === id)?.position.x ?? NaN;
    expect(x('a')).toBeLessThan(x('b'));
    expect(x('b')).toBeLessThan(x('c'));
    expect(x('c')).toBeLessThan(x('d'));
  });

  it('renders cycles, self-loops and parallel edges', () => {
    const g = run(
      world(
        [ent('a'), ent('b')],
        [
          rel('r1', 'a', 'b'),
          rel('r2', 'b', 'a'),
          rel('r3', 'a', 'a'),
          rel('r4', 'a', 'b', 'other'),
        ],
      ),
    );
    expect(g.nodes).toHaveLength(2);
    expect(g.edges).toHaveLength(4);
    for (const n of g.nodes) {
      expect(Number.isFinite(n.position.x)).toBe(true);
      expect(Number.isFinite(n.position.y)).toBe(true);
    }
  });

  it('lets overrides replace computed positions', () => {
    const base = run(dag());
    const g = run(dag(), { positions: { b: [500, -40] } });
    expect(g.nodes.find((n) => n.id === 'b')?.position).toEqual({ x: 500, y: -40 });
    expect(g.nodes.find((n) => n.id === 'a')).toEqual(base.nodes.find((n) => n.id === 'a'));
  });

  it('does not mutate the input world', () => {
    const w = dag();
    const copy = structuredClone(w);
    run(w, { positions: { a: [1, 2] } }, view({ hiddenEntityTypes: new Set(['hub']) }));
    expect(w).toEqual(copy);
  });

  it('hiding an entity type removes its nodes and touching edges', () => {
    const g = run(dag(), null, view({ hiddenEntityTypes: new Set(['hub']) }));
    expect(g.nodes.map((n) => n.id)).toEqual(['a', 'd']);
    expect(g.edges).toHaveLength(0);
  });

  it('hiding a relationship type hides those edges only', () => {
    const g = run(dag(), null, view({ hiddenRelationshipTypes: new Set(['supplies']) }));
    expect(g.nodes).toHaveLength(4);
    expect(g.edges.map((e) => e.id)).toEqual(['r3']);
  });

  it('keeps node positions stable across filter combinations', () => {
    const w = dag();
    const base = run(w);
    const pos = (g: FlowGraph) => new Map(g.nodes.map((n) => [n.id, n.position]));
    const all = pos(base);
    const filters = [
      view({ hiddenRelationshipTypes: new Set(['supplies']) }),
      view({ hiddenRelationshipTypes: new Set(['supplies', 'ships']) }),
      view({ hiddenEntityTypes: new Set(['hub']) }),
      view({
        hiddenEntityTypes: new Set(['hub']),
        hiddenRelationshipTypes: new Set(['ships']),
      }),
    ];
    for (const f of filters) {
      for (const [id, p] of pos(run(w, null, f))) expect(p).toEqual(all.get(id));
    }
  });

  it('reports node and edge counts across filter combinations', () => {
    const w = dag();
    const counts = (v: FlowViewState) => {
      const g = run(w, null, v);
      return [g.nodes.length, g.edges.length];
    };
    expect(counts(EMPTY_VIEW_STATE)).toEqual([4, 3]);
    expect(counts(view({ hiddenRelationshipTypes: new Set(['supplies']) }))).toEqual([4, 1]);
    expect(counts(view({ hiddenRelationshipTypes: new Set(['supplies', 'ships']) }))).toEqual([
      4, 0,
    ]);
    expect(counts(view({ hiddenEntityTypes: new Set(['hub']) }))).toEqual([2, 0]);
    expect(counts(view({ hiddenEntityTypes: new Set(['site']) }))).toEqual([2, 1]);
    expect(
      counts(
        view({
          hiddenEntityTypes: new Set(['site']),
          hiddenRelationshipTypes: new Set(['supplies']),
        }),
      ),
    ).toEqual([2, 0]);
  });

  it('marks selection', () => {
    const g = run(dag(), null, view({ selectedEntityKey: 'a', selectedRelationshipKey: 'r2' }));
    expect(g.nodes.filter((n) => n.selected).map((n) => n.id)).toEqual(['a']);
    expect(g.edges.filter((e) => e.selected).map((e) => e.id)).toEqual(['r2']);
  });

  it('returns an error for an unknown relationship endpoint', () => {
    expect(toFlow(world([ent('a')], [rel('r', 'a', 'zz')]), null, EMPTY_VIEW_STATE, null).ok).toBe(
      false,
    );
  });

  it('gives the same result with a precomputed layoutWorld layout', () => {
    const w = dag();
    const layout = layoutWorld(w);
    if (!layout.ok) throw new Error('expected ok');
    const v = view({ hiddenEntityTypes: new Set(['hub']) });
    expect(toFlow(w, null, v, null, layout.value)).toEqual(toFlow(w, null, v, null));
    expect(layoutWorld(world([ent('a')], [rel('r', 'a', 'zz')])).ok).toBe(false);
  });

  it('handles an empty world', () => {
    expect(run(world([], []))).toEqual({ nodes: [], edges: [] });
  });
});
