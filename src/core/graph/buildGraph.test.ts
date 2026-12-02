import { describe, expect, it } from 'vitest';
import { makeWorld } from '../../testing/repository-contract/fixtures';
import type { Entity, Relationship } from '../model/types';
import { buildGraph } from './buildGraph';

const ent = (key: string): Entity => ({
  key,
  type: 't',
  typeLabel: 'T',
  name: key,
  attributes: {},
});
const rel = (key: string, source: string, destination: string, type = 'x'): Relationship => ({
  key,
  type,
  typeLabel: type,
  source,
  destination,
  attributes: {},
});
const build = (entities: Entity[], relationships: Relationship[]) =>
  buildGraph({ entities, relationships });

describe('buildGraph', () => {
  it('builds a valid fixture world with consistent index', () => {
    const w = makeWorld();
    const r = build([...w.entities], [...w.relationships]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { index } = r.value;
    expect(index.entityKeys).toEqual(['a', 'b', 'c']);
    expect(index.relationshipKeys.length).toBe(w.relationships.length);
    for (const rr of w.relationships) {
      expect(index.out.get(rr.source)).toContain(rr);
      expect(index.in.get(rr.destination)).toContain(rr);
    }
    let outTotal = 0;
    let inTotal = 0;
    for (const k of index.entityKeys) {
      outTotal += index.out.get(k)?.length ?? 0;
      inTotal += index.in.get(k)?.length ?? 0;
    }
    expect(outTotal).toBe(w.relationships.length);
    expect(inTotal).toBe(w.relationships.length);
  });

  it('handles empty and single-entity worlds', () => {
    const empty = build([], []);
    expect(empty.ok && empty.value.warnings).toEqual([]);
    const one = build([ent('a')], []);
    expect(one.ok && one.value.warnings).toEqual([{ code: 'isolated_entity', keys: ['a'] }]);
  });

  it('collects duplicate entity and relationship keys without echoing values', () => {
    const r = build(
      [ent('secret'), ent('secret'), ent('b')],
      [rel('r', 'secret', 'b'), rel('r', 'b', 'secret')],
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.issues).toEqual([
      { field: 'entities[1].key', issue: 'duplicate' },
      { field: 'relationships[1].key', issue: 'duplicate' },
    ]);
    expect(JSON.stringify(r.error)).not.toContain('secret');
  });

  it('reports dangling source and destination, all of them', () => {
    const r = build(
      [ent('a')],
      [rel('r1', 'ghost', 'a'), rel('r2', 'a', 'phantom'), rel('r3', 'x', 'y')],
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.issues).toEqual([
      { field: 'relationships[0].source', issue: 'unknown_entity' },
      { field: 'relationships[1].destination', issue: 'unknown_entity' },
      { field: 'relationships[2].source', issue: 'unknown_entity' },
      { field: 'relationships[2].destination', issue: 'unknown_entity' },
    ]);
    expect(JSON.stringify(r.error)).not.toMatch(/ghost|phantom/);
  });

  it('keeps self-loops in out and in and warns', () => {
    const loop = rel('l', 'a', 'a');
    const r = build([ent('a')], [loop]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.index.out.get('a')).toEqual([loop]);
    expect(r.value.index.in.get('a')).toEqual([loop]);
    expect(r.value.warnings).toEqual([{ code: 'self_loop', keys: ['l'] }]);
  });

  it('warns on duplicate relationships and keeps both', () => {
    const r = build(
      [ent('a'), ent('b')],
      [rel('r2', 'a', 'b'), rel('r1', 'a', 'b'), rel('r3', 'a', 'b', 'y')],
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.warnings).toEqual([{ code: 'duplicate_relationship', keys: ['r1', 'r2'] }]);
    expect(r.value.index.out.get('a')?.map((x) => x.key)).toEqual(['r1', 'r2', 'r3']);
  });

  it('warns on isolated entities', () => {
    const r = build([ent('a'), ent('b'), ent('c')], [rel('r', 'a', 'b')]);
    expect(r.ok && r.value.warnings).toEqual([{ code: 'isolated_entity', keys: ['c'] }]);
  });

  it('is deterministic across repeated builds and input permutations', () => {
    const entities = ['d', 'a', 'c', 'b', 'é', 'Z'].map(ent);
    const rels = [
      rel('r3', 'a', 'b'),
      rel('r1', 'a', 'b'),
      rel('r2', 'c', 'c'),
      rel('r0', 'd', 'a'),
    ];
    const first = build(entities, rels);
    const again = build(entities, rels);
    const permuted = build([...entities].reverse(), [...rels].reverse());
    if (!first.ok || !again.ok || !permuted.ok) throw new Error('expected ok');
    const snap = (g: typeof first.value) => ({
      ek: g.index.entityKeys,
      rk: g.index.relationshipKeys,
      out: [...g.index.out].map(([k, v]) => [k, v.map((x) => x.key)]),
      in: [...g.index.in].map(([k, v]) => [k, v.map((x) => x.key)]),
      w: g.warnings,
    });
    expect(snap(again.value)).toEqual(snap(first.value));
    expect(snap(permuted.value)).toEqual(snap(first.value));
    expect(first.value.index.entityKeys).toEqual(['Z', 'a', 'b', 'c', 'd', 'é']);
  });

  it('treats hostile keys as plain data', () => {
    const keys = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
    const rels = keys.map((k, i) => rel(i === 0 ? '__proto__' : `r${String(i)}`, k, '__proto__'));
    const r = build(keys.map(ent), rels);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.index.in.get('__proto__')?.length).toBe(4);
    expect(r.value.index.out.get('__proto__')?.map((x) => x.key)).toEqual(['__proto__']);
    expect(r.value.index.entities.get('constructor')?.key).toBe('constructor');
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
});
