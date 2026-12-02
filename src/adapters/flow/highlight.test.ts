import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGraph, neighbours, type GraphIndex } from '../../core/graph';
import type { Entity, Relationship } from '../../core/model/types';
import { computeHighlight } from './index';

const ent = (key: string): Entity => ({
  key,
  type: 't',
  typeLabel: 't',
  name: key,
  attributes: {},
});
const rel = (key: string, source: string, destination: string): Relationship => ({
  key,
  type: 'r',
  typeLabel: 'r',
  source,
  destination,
  attributes: {},
});
const index = (keys: string[], rels: Relationship[]): GraphIndex => {
  const g = buildGraph({ entities: keys.map(ent), relationships: rels });
  if (!g.ok) throw new Error('expected ok');
  return g.value.index;
};

describe('computeHighlight', () => {
  const idx = index(
    ['a', 'b', 'c', 'd', 'z'],
    [rel('r1', 'a', 'b'), rel('r2', 'c', 'a'), rel('r3', 'b', 'c'), rel('r4', 'a', 'd')],
  );

  it('highlights the selected node, its neighbours and only incident edges', () => {
    const h = computeHighlight(idx, 'a');
    expect([...(h?.nodeKeys ?? [])].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect([...(h?.edgeKeys ?? [])].sort()).toEqual(['r1', 'r2', 'r4']);
    expect(h?.neighbourCount).toBe(3);
  });

  it('counts parallel edges once as a neighbour and highlights every edge', () => {
    const p = index(['a', 'b'], [rel('r1', 'a', 'b'), rel('r2', 'a', 'b'), rel('r3', 'b', 'a')]);
    const h = computeHighlight(p, 'a');
    expect(h?.neighbourCount).toBe(1);
    expect([...(h?.edgeKeys ?? [])].sort()).toEqual(['r1', 'r2', 'r3']);
  });

  it('handles self-loops without counting the node as its own neighbour', () => {
    const s = index(['a', 'b'], [rel('r1', 'a', 'a'), rel('r2', 'a', 'b')]);
    const h = computeHighlight(s, 'a');
    expect(h?.neighbourCount).toBe(1);
    expect([...(h?.nodeKeys ?? [])].sort()).toEqual(['a', 'b']);
    expect([...(h?.edgeKeys ?? [])].sort()).toEqual(['r1', 'r2']);
  });

  it('highlights only an isolated node, with no edges', () => {
    const h = computeHighlight(idx, 'z');
    expect([...(h?.nodeKeys ?? [])]).toEqual(['z']);
    expect(h?.edgeKeys.size).toBe(0);
    expect(h?.neighbourCount).toBe(0);
  });

  it('returns null for no selection or an unknown key', () => {
    expect(computeHighlight(idx, null)).toBeNull();
    expect(computeHighlight(idx, 'nope')).toBeNull();
  });

  it('equals the neighbour set plus the selected key for random graphs', () => {
    const keys = ['a', 'b', 'c', 'd', 'e'];
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom(...keys), fc.constantFrom(...keys)), { maxLength: 20 }),
        fc.constantFrom(...keys),
        (pairs, sel) => {
          const rels = pairs.map(([s, d], i) => rel(`r${String(i)}`, s, d));
          const i = index(keys, rels);
          const h = computeHighlight(i, sel);
          const expected = new Set([sel, ...neighbours(i, sel, 'both')]);
          expect(h?.nodeKeys).toEqual(expected);
          const incident = rels.filter((r) => r.source === sel || r.destination === sel);
          expect(h?.edgeKeys).toEqual(new Set(incident.map((r) => r.key)));
          for (const r of incident) {
            expect(h?.nodeKeys.has(r.source) && h.nodeKeys.has(r.destination)).toBe(true);
          }
        },
      ),
    );
  });
});
