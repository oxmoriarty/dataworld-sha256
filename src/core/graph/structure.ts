/**
 * Pure, iterative structural algorithms over a GraphIndex (design 7, R-3.3). Connectivity facts
 * only. Nothing here mutates the index or its world. Ordering uses compareKeys (UTF-16 code
 * units), never locale order. No recursion anywhere, so deep or large graphs cannot overflow the stack.
 */
import type { Entity, Relationship } from '../model/types';
import { compareKeys, type GraphIndex } from './graphIndex';

/** Which adjacency lists `neighbours` follows. */
export type NeighbourDirection = 'in' | 'out' | 'both';

/**
 * Distinct neighbouring entity keys of `key`, sorted. 'out' lists destinations of outgoing
 * relationships, 'in' lists sources of incoming ones, 'both' is their union. Parallel
 * relationships yield one neighbour. Self-loops: an entity with a self-loop is its own
 * neighbour in 'in', 'out' and 'both'. An unknown key yields an empty list (never throws).
 */
export function neighbours(
  index: GraphIndex,
  key: string,
  direction: NeighbourDirection = 'both',
): string[] {
  const found = new Set<string>();
  if (direction !== 'in') {
    for (const r of index.out.get(key) ?? []) found.add(r.destination);
  }
  if (direction !== 'out') {
    for (const r of index.in.get(key) ?? []) found.add(r.source);
  }
  return [...found].sort(compareKeys);
}

/** Distinct sorted destinations of `key`. See `neighbours`. */
export function outgoingNeighbours(index: GraphIndex, key: string): string[] {
  return neighbours(index, key, 'out');
}

/** Distinct sorted sources into `key`. See `neighbours`. */
export function incomingNeighbours(index: GraphIndex, key: string): string[] {
  return neighbours(index, key, 'in');
}

/**
 * Subgraph by relationship type, returned as a new GraphIndex (the original index and world are
 * untouched; entity and relationship objects are shared, not copied). Semantics:
 * - A relationship is kept iff its `type` is in `relationshipTypes` (exact, case-sensitive match).
 * - An entity is kept iff it is the source or destination of a kept relationship. Entities with
 *   no kept relationship, including originally isolated ones, are dropped.
 * - An empty filter keeps nothing, so the result is an empty index. Unknown types match nothing
 *   and are ignored, so a filter of only unknown types is also empty.
 * Adjacency lists keep the original relationship-key order.
 */
export function subgraphByRelationshipTypes(
  index: GraphIndex,
  relationshipTypes: Iterable<string>,
): GraphIndex {
  const allowed = new Set(relationshipTypes);
  const relationshipKeys: string[] = [];
  const relationships = new Map<string, Relationship>();
  const used = new Set<string>();
  for (const k of index.relationshipKeys) {
    const r = index.relationships.get(k);
    if (!r || !allowed.has(r.type)) continue;
    relationshipKeys.push(k);
    relationships.set(k, r);
    used.add(r.source);
    used.add(r.destination);
  }
  const entityKeys = index.entityKeys.filter((k) => used.has(k));
  const entities = new Map<string, Entity>();
  const out = new Map<string, Relationship[]>();
  const inn = new Map<string, Relationship[]>();
  for (const k of entityKeys) {
    const e = index.entities.get(k);
    if (e) entities.set(k, e);
    out.set(k, []);
    inn.set(k, []);
  }
  for (const k of relationshipKeys) {
    const r = relationships.get(k);
    if (!r) continue;
    out.get(r.source)?.push(r);
    inn.get(r.destination)?.push(r);
  }
  return { entityKeys, relationshipKeys, entities, relationships, out, in: inn };
}

/**
 * Weakly connected components: relationship direction is ignored. Each component lists its entity
 * keys sorted; components are ordered by their smallest key. An isolated entity is a component of
 * one. A self-loop does not join anything. An empty graph yields no components.
 */
export function weakComponents(index: GraphIndex): string[][] {
  const seen = new Set<string>();
  const components: string[][] = [];
  for (const start of index.entityKeys) {
    if (seen.has(start)) continue;
    seen.add(start);
    const members = [start];
    for (const current of members) {
      for (const n of neighbours(index, current, 'both')) {
        if (seen.has(n)) continue;
        seen.add(n);
        members.push(n);
      }
    }
    components.push(members.sort(compareKeys));
  }
  return components;
}

export interface CycleResult {
  readonly hasCycle: boolean;
  /**
   * One directed cycle when `hasCycle`, else empty. Entities in walk order: each entity has a
   * relationship to the next, and the last to the first. A self-loop gives a single entity.
   * Found by DFS from roots in key order following destinations in key order, so it is deterministic.
   */
  readonly cycle: readonly string[];
}

/** Directed cycle detection by iterative DFS. A self-loop is a cycle. Handles disconnected graphs. */
export function findCycle(index: GraphIndex): CycleResult {
  const state = new Map<string, 'active' | 'done'>();
  interface Frame {
    readonly key: string;
    readonly next: readonly string[];
    at: number;
  }
  for (const root of index.entityKeys) {
    if (state.has(root)) continue;
    state.set(root, 'active');
    const stack: Frame[] = [{ key: root, next: neighbours(index, root, 'out'), at: 0 }];
    for (let top = stack[stack.length - 1]; top; top = stack[stack.length - 1]) {
      const n = top.next[top.at];
      if (n === undefined) {
        state.set(top.key, 'done');
        stack.pop();
        continue;
      }
      top.at += 1;
      const s = state.get(n);
      if (s === 'active') {
        const from = stack.findIndex((f) => f.key === n);
        return { hasCycle: true, cycle: stack.slice(from).map((f) => f.key) };
      }
      if (s === undefined) {
        state.set(n, 'active');
        stack.push({ key: n, next: neighbours(index, n, 'out'), at: 0 });
      }
    }
  }
  return { hasCycle: false, cycle: [] };
}

export type TopologicalLayering =
  | {
      readonly acyclic: true;
      /** Layer 0 holds entities with no incoming relationships; each entity sits one layer after its deepest predecessor. Each layer is sorted. */
      readonly layers: readonly (readonly string[])[];
    }
  | {
      readonly acyclic: false;
      /**
       * Entities Kahn's algorithm could not release, sorted: those on a cycle (self-loops
       * included) and those reachable from one. This is a diagnostic, not an ordering; no layers
       * are returned.
       */
      readonly blocked: readonly string[];
    };

/**
 * Kahn's algorithm by layers. Parallel relationships count once per relationship toward in-degree
 * and are released together. A cyclic input (a self-loop included) returns `acyclic: false` with
 * no layers. An empty graph is acyclic with zero layers.
 */
export function topologicalLayers(index: GraphIndex): TopologicalLayering {
  const remaining = new Map<string, number>();
  for (const k of index.entityKeys) remaining.set(k, index.in.get(k)?.length ?? 0);
  let layer = index.entityKeys.filter((k) => remaining.get(k) === 0);
  const layers: string[][] = [];
  let placed = 0;
  while (layer.length > 0) {
    layers.push(layer);
    placed += layer.length;
    const next = new Set<string>();
    for (const k of layer) {
      for (const r of index.out.get(k) ?? []) {
        const left = (remaining.get(r.destination) ?? 0) - 1;
        remaining.set(r.destination, left);
        if (left === 0) next.add(r.destination);
      }
    }
    layer = [...next].sort(compareKeys);
  }
  if (placed === index.entityKeys.length) return { acyclic: true, layers };
  return {
    acyclic: false,
    blocked: index.entityKeys.filter((k) => (remaining.get(k) ?? 0) > 0),
  };
}

export interface EntityDegree {
  readonly key: string;
  readonly inDegree: number;
  readonly outDegree: number;
  /** inDegree + outDegree. A self-loop adds one to each, so it counts twice. */
  readonly totalDegree: number;
}

export interface DegreeSummary {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
}

export interface DegreeStats {
  /** One entry per entity, in entity-key order. Parallel relationships each count. */
  readonly entities: readonly EntityDegree[];
  /** Aggregates over entities. `null` for an empty graph (no entity, so no min, max or mean). */
  readonly inDegree: DegreeSummary | null;
  readonly outDegree: DegreeSummary | null;
  readonly totalDegree: DegreeSummary | null;
}

function summarise(values: readonly number[]): DegreeSummary | null {
  if (values.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, mean: sum / values.length };
}

/** Per-entity degrees and aggregate min, max and mean. Isolated entities have degree 0. */
export function degreeStats(index: GraphIndex): DegreeStats {
  const entities = index.entityKeys.map((key) => {
    const inDegree = index.in.get(key)?.length ?? 0;
    const outDegree = index.out.get(key)?.length ?? 0;
    return { key, inDegree, outDegree, totalDegree: inDegree + outDegree };
  });
  return {
    entities,
    inDegree: summarise(entities.map((e) => e.inDegree)),
    outDegree: summarise(entities.map((e) => e.outDegree)),
    totalDegree: summarise(entities.map((e) => e.totalDegree)),
  };
}
