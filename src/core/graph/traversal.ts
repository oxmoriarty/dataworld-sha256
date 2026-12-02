/**
 * Pure, iterative graph traversal over a GraphIndex (design 7). Connectivity facts only.
 * Nothing here mutates the index or the world it came from. Ordering uses compareKeys
 * (UTF-16 code units), never locale order.
 */
import type { Relationship } from '../model/types';
import { compareKeys, type GraphIndex } from './graphIndex';

/** Decides whether a relationship may be traversed. */
export type RelationshipPredicate = (relationship: Relationship) => boolean;

/** Predicate that accepts relationships whose `type` is one of `flowTypes`. */
export function flowRelationships(flowTypes: readonly string[]): RelationshipPredicate {
  const allowed = new Set(flowTypes);
  return (r) => allowed.has(r.type);
}

export interface TraversalOptions {
  /** Relationships that fail the predicate are not followed. Default: follow all. */
  readonly filter?: RelationshipPredicate;
}

/** How an entity was first reached: from `entity` through `relationship`. */
export interface ParentLink {
  readonly entity: string;
  readonly relationship: string;
}

export interface BfsResult {
  /** Valid, distinct source keys in code-unit order. */
  readonly sources: readonly string[];
  /** Requested source keys that are not entities of the index, sorted and distinct. Ignored, no error. */
  readonly unknownSources: readonly string[];
  /** Every reached entity (sources included) in visit order. */
  readonly order: readonly string[];
  /** Hop count from the nearest source. */
  readonly depth: ReadonlyMap<string, number>;
  /** Parent link per reached non-source entity. Sources have no entry. */
  readonly parent: ReadonlyMap<string, ParentLink>;
}

export interface GraphPath {
  /** Entity keys from start to end, inclusive. */
  readonly entities: readonly string[];
  /** Relationship keys; relationships[i] joins entities[i] to entities[i + 1]. */
  readonly relationships: readonly string[];
}

function splitSources(
  index: GraphIndex,
  requested: Iterable<string>,
): { valid: string[]; unknown: string[] } {
  const seen = new Set<string>();
  const valid: string[] = [];
  const unknown: string[] = [];
  for (const key of requested) {
    if (seen.has(key)) continue;
    seen.add(key);
    (index.entities.has(key) ? valid : unknown).push(key);
  }
  return { valid: valid.sort(compareKeys), unknown: unknown.sort(compareKeys) };
}

/**
 * Multi-source forward BFS. Sources are processed in entity-key order and each entity's
 * out-edges in (destination key, relationship key) order, so the queue stays in lexicographic
 * path order level by level. The first discoverer of an entity is therefore its lexicographically
 * smallest parent chain (R-6.3 AC2), and results do not depend on input order. Unknown source keys are
 * skipped and reported in `unknownSources` (the graph API never throws on bad keys). Each
 * entity is visited once, so cycles terminate. O(V + E).
 */
export function bfs(
  index: GraphIndex,
  sources: Iterable<string>,
  options: TraversalOptions = {},
): BfsResult {
  const filter = options.filter;
  const { valid, unknown } = splitSources(index, sources);
  const depth = new Map<string, number>();
  const parent = new Map<string, ParentLink>();
  const order: string[] = [];
  for (const s of valid) {
    depth.set(s, 0);
    order.push(s);
  }
  // `order` doubles as the queue: array iteration also visits entries appended during the loop.
  for (const current of order) {
    const d = (depth.get(current) ?? 0) + 1;
    const edges = [...(index.out.get(current) ?? [])].sort(
      (x, y) => compareKeys(x.destination, y.destination) || compareKeys(x.key, y.key),
    );
    for (const r of edges) {
      if (filter && !filter(r)) continue;
      if (depth.has(r.destination)) continue;
      depth.set(r.destination, d);
      parent.set(r.destination, { entity: current, relationship: r.key });
      order.push(r.destination);
    }
  }
  return { sources: valid, unknownSources: unknown, order, depth, parent };
}

/** Rebuilds the path from the nearest source to `target` using parent pointers, or null if unreached. */
export function pathFromResult(result: BfsResult, target: string): GraphPath | null {
  if (!result.depth.has(target)) return null;
  const entities: string[] = [target];
  const relationships: string[] = [];
  let at = target;
  for (let link = result.parent.get(at); link !== undefined; link = result.parent.get(at)) {
    relationships.push(link.relationship);
    entities.push(link.entity);
    at = link.entity;
  }
  return { entities: entities.reverse(), relationships: relationships.reverse() };
}

export interface DisruptionReach {
  /** Valid disrupted keys, sorted. */
  readonly disrupted: readonly string[];
  /** Requested keys that are not entities, sorted. Ignored. */
  readonly unknownDisrupted: readonly string[];
  /** Entities reachable through permitted relationships that are not themselves disrupted, sorted. */
  readonly affected: readonly string[];
  /** Permitted relationships whose source is disrupted or affected, sorted by key. */
  readonly affectedRelationships: readonly string[];
  /** Hops from the nearest disrupted entity, for affected entities. */
  readonly hops: ReadonlyMap<string, number>;
}

/**
 * Disruption reach built on `bfs`. Pass `flowRelationships(world.flowTypes)` as the filter to
 * restrict to flow. A disrupted sink yields an empty affected set. Not the full P7 propagation.
 */
export function disruptionReach(
  index: GraphIndex,
  disrupted: Iterable<string>,
  options: TraversalOptions = {},
): DisruptionReach {
  const result = bfs(index, disrupted, options);
  const filter = options.filter;
  const isDisrupted = new Set(result.sources);
  const affected: string[] = [];
  const hops = new Map<string, number>();
  const relationships: string[] = [];
  for (const key of result.order) {
    if (!isDisrupted.has(key)) {
      affected.push(key);
      hops.set(key, result.depth.get(key) ?? 0);
    }
    for (const r of index.out.get(key) ?? []) {
      if (!filter || filter(r)) relationships.push(r.key);
    }
  }
  return {
    disrupted: result.sources,
    unknownDisrupted: result.unknownSources,
    affected: affected.sort(compareKeys),
    affectedRelationships: relationships.sort(compareKeys),
    hops,
  };
}

/**
 * Unweighted shortest path from `from` to `to`; null if either key is unknown or `to` is
 * unreachable. `from === to` gives a single-entity path. Among equal-length paths the one with
 * the lexicographically smallest entity sequence wins (then smallest relationship keys for
 * parallel edges): a backward BFS from `to` visits each level in key order, so every entity's
 * stored next hop is the smallest key one hop closer to `to`. The path is read off the next-hop
 * pointers. O(V + E) plus sorting each frontier.
 */
export function shortestPath(
  index: GraphIndex,
  from: string,
  to: string,
  options: TraversalOptions = {},
): GraphPath | null {
  if (!index.entities.has(from) || !index.entities.has(to)) return null;
  const filter = options.filter;
  const next = new Map<string, ParentLink>();
  const seen = new Set<string>([to]);
  let frontier = [to];
  while (frontier.length > 0 && !seen.has(from)) {
    frontier.sort(compareKeys);
    const level: string[] = [];
    for (const current of frontier) {
      for (const r of index.in.get(current) ?? []) {
        if (filter && !filter(r)) continue;
        if (seen.has(r.source)) continue;
        seen.add(r.source);
        next.set(r.source, { entity: current, relationship: r.key });
        level.push(r.source);
      }
    }
    frontier = level;
  }
  if (!seen.has(from)) return null;
  const entities = [from];
  const relationships: string[] = [];
  let at = from;
  for (let link = next.get(at); link !== undefined; link = next.get(at)) {
    relationships.push(link.relationship);
    entities.push(link.entity);
    at = link.entity;
  }
  return { entities, relationships };
}
