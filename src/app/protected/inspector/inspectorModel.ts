/** Pure view-model for the entity inspector (R-5.1). No React, no I/O. */
import {
  compareKeys,
  flowRelationships,
  neighbours,
  type GraphIndex,
  type GraphPath,
} from '../../../core/graph';
import type { ScenarioResult } from '../../../core/simulation';

/** Lists longer than this are collapsed behind "show all" (R-5.1 AC5). */
export const COLLAPSE_LIMIT = 25;

export interface InspectorRelationshipRow {
  readonly relationshipKey: string;
  readonly type: string;
  readonly typeLabel: string;
  /** The entity at the other end. For a self-loop this is the entity itself. */
  readonly otherKey: string;
  readonly otherName: string;
}

export interface InspectorConnectedRow {
  readonly key: string;
  readonly name: string;
  readonly typeLabel: string;
}

export interface InspectorAttribute {
  readonly name: string;
  readonly value: string;
}

export interface InspectorPathStep {
  readonly key: string;
  readonly name: string;
  /** Label of the relationship that leads to this entity. Null for the first entity. */
  readonly viaLabel: string | null;
}

/** What the active scenario says about one entity (R-5.2 AC1). */
export interface InspectorScenario {
  readonly role: 'disrupted' | 'affected' | 'unaffected';
  /**
   * Disrupted entities from which this entity is reachable over the flow types, sorted by key.
   * For a disrupted entity this is the entity itself. Empty when unaffected.
   */
  readonly disrupting: readonly { readonly key: string; readonly name: string }[];
  /** For an affected entity: whether it still has a path from a source entity. Otherwise null. */
  readonly retainsPath: boolean | null;
  /** One shortest path from the nearest disrupted entity, for an affected entity. */
  readonly path: readonly InspectorPathStep[] | null;
  readonly pathKeys: readonly string[];
  readonly hops: number | null;
}

export interface InspectorModel {
  readonly key: string;
  readonly name: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly description: string | null;
  readonly attributes: readonly InspectorAttribute[];
  /** Baseline world: every entity is operational. Scenario state arrives with P7. */
  readonly operationalState: 'operational';
  readonly inDegree: number;
  readonly outDegree: number;
  readonly incoming: readonly InspectorRelationshipRow[];
  readonly outgoing: readonly InspectorRelationshipRow[];
  readonly connected: readonly InspectorConnectedRow[];
  /** Null when no scenario is shown. */
  readonly scenario: InspectorScenario | null;
}

/** Disrupted entities that reach `key` over the flow types: a reverse walk, O(V + E). */
function disruptingEntities(
  index: GraphIndex,
  result: ScenarioResult,
  key: string,
): readonly string[] {
  const isFlow = flowRelationships(result.propagation.flowTypes);
  const disrupted = new Set(result.propagation.disrupted);
  const seen = new Set<string>([key]);
  const found: string[] = [];
  for (const at of seen) {
    for (const r of index.in.get(at) ?? []) {
      if (!isFlow(r) || seen.has(r.source)) continue;
      seen.add(r.source);
      if (disrupted.has(r.source)) found.push(r.source);
    }
  }
  return found.sort(compareKeys);
}

function pathSteps(index: GraphIndex, path: GraphPath): InspectorPathStep[] {
  return path.entities.map((k, i) => {
    const via = i === 0 ? undefined : path.relationships[i - 1];
    const rel = via === undefined ? undefined : index.relationships.get(via);
    return {
      key: k,
      name: index.entities.get(k)?.name ?? k,
      viaLabel: i === 0 ? null : (rel?.typeLabel ?? via ?? ''),
    };
  });
}

/** The scenario facts for one entity, taken from the result and the graph. Null for no run. */
export function buildInspectorScenario(
  index: GraphIndex,
  result: ScenarioResult | null,
  key: string,
): InspectorScenario | null {
  if (result === null) return null;
  const { propagation, alternatives } = result;
  const named = (k: string) => ({ key: k, name: index.entities.get(k)?.name ?? k });
  if (propagation.disrupted.includes(key)) {
    return {
      role: 'disrupted',
      disrupting: [named(key)],
      retainsPath: null,
      path: null,
      pathKeys: [],
      hops: null,
    };
  }
  const path = propagation.paths.get(key);
  if (!path) {
    return {
      role: 'unaffected',
      disrupting: [],
      retainsPath: null,
      path: null,
      pathKeys: [],
      hops: null,
    };
  }
  return {
    role: 'affected',
    disrupting: disruptingEntities(index, result, key).map(named),
    retainsPath: alternatives.retainsUpstreamPath.get(key) ?? false,
    path: pathSteps(index, path),
    pathKeys: path.entities,
    hops: path.relationships.length,
  };
}

/** Builds the model for one entity, or null when the key is not in the index. */
export function buildInspectorModel(
  index: GraphIndex,
  key: string,
  scenario: ScenarioResult | null = null,
): InspectorModel | null {
  const entity = index.entities.get(key);
  if (!entity) return null;
  const row = (relationshipKey: string, otherKey: string): InspectorRelationshipRow | null => {
    const r = index.relationships.get(relationshipKey);
    if (!r) return null;
    return {
      relationshipKey,
      type: r.type,
      typeLabel: r.typeLabel,
      otherKey,
      otherName: index.entities.get(otherKey)?.name ?? otherKey,
    };
  };
  const rows = (
    list: readonly { key: string }[] | undefined,
    other: (r: { source: string; destination: string }) => string,
  ): InspectorRelationshipRow[] =>
    (list ?? []).flatMap((r) => {
      const full = index.relationships.get(r.key);
      const built = full ? row(r.key, other(full)) : null;
      return built ? [built] : [];
    });
  const incoming = rows(index.in.get(key), (r) => r.source);
  const outgoing = rows(index.out.get(key), (r) => r.destination);
  return {
    key,
    name: entity.name,
    type: entity.type,
    typeLabel: entity.typeLabel,
    description:
      entity.description !== undefined && entity.description !== '' ? entity.description : null,
    // Attribute maps may hold hostile names such as "__proto__": read them as plain data.
    attributes: Object.entries(entity.attributes).map(([name, value]) => ({ name, value })),
    operationalState: 'operational',
    inDegree: incoming.length,
    outDegree: outgoing.length,
    incoming,
    outgoing,
    // The entity itself is not its own neighbour; a self-loop still shows under relationships.
    connected: neighbours(index, key, 'both')
      .filter((k) => k !== key)
      .map((k) => {
        const e = index.entities.get(k);
        return { key: k, name: e?.name ?? k, typeLabel: e?.typeLabel ?? '' };
      }),
    scenario: buildInspectorScenario(index, scenario, key),
  };
}

export type WorldStatus = 'ready' | 'loading' | 'error' | 'none';

export interface InspectorActionInput {
  readonly worldStatus: WorldStatus;
  /** Key of the selected entity, or null when nothing is selected. */
  readonly selectedKey: string | null;
  /** True when the selected entity is hidden on the canvas by a type filter. */
  readonly hidden: boolean;
  /** True when a provenance record handler has been supplied. */
  readonly canCreateRecord: boolean;
}

export interface ActionState {
  readonly enabled: boolean;
  /** Why the action is disabled; null when enabled. */
  readonly message: string | null;
}

export interface InspectorActions {
  readonly disrupt: ActionState;
  readonly createRecord: ActionState;
}

const ENABLED: ActionState = { enabled: true, message: null };
const off = (message: string): ActionState => ({ enabled: false, message });

/** The state shared by both actions: they need a loaded world and a visible selected entity. */
function commonBlock(input: InspectorActionInput): string | null {
  switch (input.worldStatus) {
    case 'none':
      return 'Load a world first.';
    case 'loading':
      return 'The world is still loading.';
    case 'error':
      return 'The world could not be loaded.';
    case 'ready':
      break;
  }
  if (input.selectedKey === null) return 'Select an entity first.';
  if (input.hidden) return 'This entity is hidden by a filter. Show its type to use this action.';
  return null;
}

/**
 * Enabled state and reason for each inspector action (R-5.3). Neither action needs
 * connectivity: creating a record is local, so no network condition appears here.
 */
export function inspectorActions(input: InspectorActionInput): InspectorActions {
  const blocked = commonBlock(input);
  return {
    disrupt: blocked === null ? ENABLED : off(blocked),
    createRecord:
      blocked !== null
        ? off(blocked)
        : input.canCreateRecord
          ? ENABLED
          : off('Provenance records are not available yet in this version.'),
  };
}

/** Scenario Lab route carrying the entity key as an encoded query parameter. */
export function disruptHref(key: string): string {
  return `/app/scenarios?entity=${encodeURIComponent(key)}`;
}
