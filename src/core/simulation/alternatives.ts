/**
 * Alternative detection (R-6.4). Graph structure only: connectivity facts, no capacity,
 * lead time, qualification or interchangeability. Pure and deterministic.
 */
import { compareKeys, type GraphIndex } from '../graph/graphIndex';
import { bfs, flowRelationships } from '../graph/traversal';
import type { PropagationResult } from './propagate';

/** R-6.4 AC3. P7.4 consolidates the limitation statements. */
export const ALTERNATIVES_STRUCTURAL_STATEMENT =
  'These are structural findings from the graph. The graph does not encode capacity, lead time, qualification, or interchangeability.';

export interface SubstituteFinding {
  /** The disrupted entity D. */
  readonly disrupted: string;
  /** A direct downstream entity X of D via a flow relationship. */
  readonly downstream: string;
  /** Other non-disrupted entities of D's type with a flow relationship into X, sorted. */
  readonly candidates: readonly string[];
}

export interface AlternativeFindings {
  /**
   * Per affected entity (sorted by key): true when it is reachable from at least one source
   * entity without passing through a disrupted entity.
   */
  readonly retainsUpstreamPath: ReadonlyMap<string, boolean>;
  /** One finding per (disrupted, downstream) pair, sorted by disrupted then downstream key. */
  readonly substitutes: readonly SubstituteFinding[];
  readonly statement: string;
}

/**
 * Source entities have no incoming flow relationship (a flow self-loop counts as incoming).
 * One BFS runs from the non-disrupted sources and never enters or leaves a disrupted entity.
 * An entity that no source reaches, such as one only on a cycle, has no retained path.
 *
 * Substitutes are reported only for downstream entities X that are not disrupted. This
 * deliberately narrows R-6.4 ("each direct downstream entity X"): a substitute for D cannot keep
 * an X supplied when X itself is offline, so a pair with a disrupted X has no meaning. Candidates
 * exclude D and any disrupted entity.
 */
export function findAlternatives(
  index: GraphIndex,
  propagation: PropagationResult,
): AlternativeFindings {
  const isFlow = flowRelationships(propagation.flowTypes);
  const disrupted = new Set(propagation.disrupted);

  const sources = index.entityKeys.filter(
    (k) => !disrupted.has(k) && !(index.in.get(k) ?? []).some(isFlow),
  );
  const reach = bfs(index, sources, {
    filter: (r) => isFlow(r) && !disrupted.has(r.source) && !disrupted.has(r.destination),
  });
  const retainsUpstreamPath = new Map<string, boolean>();
  for (const key of propagation.affected) retainsUpstreamPath.set(key, reach.depth.has(key));

  const substitutes: SubstituteFinding[] = [];
  for (const d of propagation.disrupted) {
    const type = index.entities.get(d)?.type;
    const downstream = new Set<string>();
    for (const r of index.out.get(d) ?? []) {
      if (isFlow(r) && !disrupted.has(r.destination)) downstream.add(r.destination);
    }
    for (const x of [...downstream].sort(compareKeys)) {
      const candidates = new Set<string>();
      for (const r of index.in.get(x) ?? []) {
        if (
          isFlow(r) &&
          r.source !== d &&
          !disrupted.has(r.source) &&
          index.entities.get(r.source)?.type === type
        ) {
          candidates.add(r.source);
        }
      }
      substitutes.push({
        disrupted: d,
        downstream: x,
        candidates: [...candidates].sort(compareKeys),
      });
    }
  }
  return {
    retainsUpstreamPath,
    substitutes,
    statement: ALTERNATIVES_STRUCTURAL_STATEMENT,
  };
}
