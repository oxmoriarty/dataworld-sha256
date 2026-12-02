/**
 * Disruption propagation (design 7, R-6.2, R-6.3). Pure and deterministic: reads a GraphIndex,
 * never mutates it or the world behind it, and returns a fresh result. Discarding the result is
 * the whole of "reset"; nothing is stored. Built on `bfs`, so each affected entity gets one
 * shortest path from its nearest disrupted entity, and among equal-length paths the
 * lexicographically smallest chain wins (R-6.3 AC2).
 */
import { compareKeys, type GraphIndex } from '../graph/graphIndex';
import { bfs, flowRelationships, pathFromResult, type GraphPath } from '../graph/traversal';

export interface PropagationResult {
  /** Valid disrupted entity keys, distinct and sorted. */
  readonly disrupted: readonly string[];
  /** Requested keys that are not entities, distinct and sorted. Ignored by the propagation. */
  readonly unknownDisrupted: readonly string[];
  /** Entities reached through flow relationships that are not themselves disrupted, sorted. */
  readonly affected: readonly string[];
  /** True when nothing downstream is affected, for example a disrupted sink or no valid input (R-6.2 AC4). */
  readonly noAffected: boolean;
  /** Hops from the nearest disrupted entity, per affected entity. */
  readonly hops: ReadonlyMap<string, number>;
  /** One shortest path per affected entity, starting at a disrupted entity and ending at the key. */
  readonly paths: ReadonlyMap<string, GraphPath>;
  /** Flow relationships whose source is disrupted or affected, sorted by key. */
  readonly affectedRelationships: readonly string[];
  /** The flow relationship types that were followed, as given. */
  readonly flowTypes: readonly string[];
}

/**
 * Propagates the disruption of `disrupted` entities downstream along relationships whose type is
 * in `flowTypes`. Unknown keys are ignored and reported; duplicates count once; input order does
 * not matter. O(V + E) plus sorting.
 */
export function propagate(
  index: GraphIndex,
  disrupted: Iterable<string>,
  flowTypes: readonly string[],
): PropagationResult {
  const filter = flowRelationships(flowTypes);
  const result = bfs(index, disrupted, { filter });
  const isDisrupted = new Set(result.sources);
  const affected: string[] = [];
  const hops = new Map<string, number>();
  const paths = new Map<string, GraphPath>();
  const relationships: string[] = [];
  for (const key of result.order) {
    if (!isDisrupted.has(key)) {
      affected.push(key);
      hops.set(key, result.depth.get(key) ?? 0);
      const path = pathFromResult(result, key);
      if (path) paths.set(key, path);
    }
    for (const r of index.out.get(key) ?? []) {
      if (filter(r)) relationships.push(r.key);
    }
  }
  affected.sort(compareKeys);
  return {
    disrupted: result.sources,
    unknownDisrupted: result.unknownSources,
    affected,
    noAffected: affected.length === 0,
    hops,
    paths,
    affectedRelationships: relationships.sort(compareKeys),
    flowTypes: [...flowTypes],
  };
}
