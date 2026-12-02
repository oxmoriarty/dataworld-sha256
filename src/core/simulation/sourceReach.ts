/**
 * Shared by alternatives and compare. Source entities have no incoming flow relationship (a flow
 * self-loop counts as incoming). One BFS runs from the non-disrupted sources and never enters or
 * leaves a disrupted entity. An entity that no source reaches, such as one only on a cycle, is
 * not in the result.
 */
import type { GraphIndex } from '../graph/graphIndex';
import { bfs, type BfsResult, type RelationshipPredicate } from '../graph/traversal';

export function reachFromSources(
  index: GraphIndex,
  isFlow: RelationshipPredicate,
  disrupted: ReadonlySet<string>,
): BfsResult {
  const sources = index.entityKeys.filter(
    (k) => !disrupted.has(k) && !(index.in.get(k) ?? []).some(isFlow),
  );
  return bfs(index, sources, {
    filter: (r) => isFlow(r) && !disrupted.has(r.source) && !disrupted.has(r.destination),
  });
}
