/**
 * Scenario compare data (R-6.5 AC2, design 7). Pure and deterministic: reads a GraphIndex and the
 * propagation result, never mutates either. Counts and lists only; wording belongs to P7.4.
 */
import type { Entity, Relationship } from '../model/types';
import { compareKeys, type GraphIndex } from '../graph/graphIndex';
import { flowRelationships } from '../graph/traversal';
import { subgraphByRelationshipTypes, weakComponents } from '../graph/structure';
import { findAlternatives, type AlternativeFindings } from './alternatives';
import { propagate, type PropagationResult } from './propagate';
import { reachFromSources } from './sourceReach';

export interface EntityStateChange {
  readonly key: string;
  readonly from: 'operational';
  /** 'offline' for a disrupted entity, 'affected' for one reached downstream. */
  readonly to: 'offline' | 'affected';
}

export interface BeforeAfter {
  readonly before: number;
  readonly after: number;
}

export interface ScenarioDiff {
  /** Disrupted and affected entities, sorted by key. */
  readonly entitiesChangedState: readonly EntityStateChange[];
  /** Flow relationships whose source is disrupted or affected, sorted by key. */
  readonly affectedRelationships: readonly string[];
  readonly affectedRelationshipCount: number;
  /**
   * Entities with a path from a source entity. Sources have no incoming flow relationship.
   * Before: entities reached from all sources, sources included. After: the same count with the
   * disrupted entities removed (sources that are disrupted are gone, no path enters or leaves a
   * disrupted entity, and a disrupted entity is never counted). Same rule as the retained path
   * in alternatives. Entities only on a cycle have no source and are never counted.
   */
  readonly sourceReachable: BeforeAfter;
  /**
   * Weakly connected components over flow relationships. Every entity counts, so an entity with
   * no flow relationship is its own component. Before: all entities. After: all non-disrupted
   * entities, with relationships touching a disrupted entity removed, so an entity left with no
   * flow neighbour is its own component. Both numbers use the same basis and are comparable.
   */
  readonly weakComponents: BeforeAfter;
}

/** The flow subgraph of `index` without the `removed` entities and the relationships touching them. */
function flowSubgraphWithout(
  index: GraphIndex,
  flowTypes: readonly string[],
  removed: ReadonlySet<string>,
): GraphIndex {
  const flow = subgraphByRelationshipTypes(index, flowTypes);
  // Every entity of the index stays, so entities without a flow relationship count as components.
  const entityKeys = index.entityKeys.filter((k) => !removed.has(k));
  const relationshipKeys: string[] = [];
  const entities = new Map<string, Entity>();
  const relationships = new Map<string, Relationship>();
  const out = new Map<string, Relationship[]>();
  const inn = new Map<string, Relationship[]>();
  for (const k of entityKeys) {
    const e = index.entities.get(k);
    if (e) entities.set(k, e);
    out.set(k, []);
    inn.set(k, []);
  }
  for (const k of flow.relationshipKeys) {
    const r = flow.relationships.get(k);
    if (!r || removed.has(r.source) || removed.has(r.destination)) continue;
    relationshipKeys.push(k);
    relationships.set(k, r);
    out.get(r.source)?.push(r);
    inn.get(r.destination)?.push(r);
  }
  return { entityKeys, relationshipKeys, entities, relationships, out, in: inn };
}

/** Builds the R-6.5 AC2 diff from a propagation result. O(V + E). */
export function compareScenario(index: GraphIndex, propagation: PropagationResult): ScenarioDiff {
  const isFlow = flowRelationships(propagation.flowTypes);
  const disrupted = new Set(propagation.disrupted);

  const entitiesChangedState: EntityStateChange[] = [
    ...propagation.disrupted.map((key) => ({ key, from: 'operational', to: 'offline' }) as const),
    ...propagation.affected.map((key) => ({ key, from: 'operational', to: 'affected' }) as const),
  ].sort((a, b) => compareKeys(a.key, b.key));

  const none: ReadonlySet<string> = new Set();
  const reachBefore = reachFromSources(index, isFlow, none).depth.size;
  const reachAfter = reachFromSources(index, isFlow, disrupted).depth.size;

  return {
    entitiesChangedState,
    affectedRelationships: propagation.affectedRelationships,
    affectedRelationshipCount: propagation.affectedRelationships.length,
    sourceReachable: { before: reachBefore, after: reachAfter },
    weakComponents: {
      before: weakComponents(flowSubgraphWithout(index, propagation.flowTypes, none)).length,
      after: weakComponents(flowSubgraphWithout(index, propagation.flowTypes, disrupted)).length,
    },
  };
}

/**
 * Everything one scenario run produces. Persistence fields (id, scenarioId, datasetHash,
 * computedAt) belong to the P16 storage layer and are not part of this pure result.
 */
export interface ScenarioResult {
  readonly propagation: PropagationResult;
  readonly alternatives: AlternativeFindings;
  readonly diff: ScenarioDiff;
}

/** Runs propagate, findAlternatives and compareScenario. Pure and deterministic. */
export function computeScenarioResult(
  index: GraphIndex,
  disrupted: Iterable<string>,
  flowTypes: readonly string[],
): ScenarioResult {
  const propagation = propagate(index, disrupted, flowTypes);
  return {
    propagation,
    alternatives: findAlternatives(index, propagation),
    diff: compareScenario(index, propagation),
  };
}
