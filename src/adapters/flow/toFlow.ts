/**
 * (world, layoutOverrides, viewState, scenarioResult | null) -> nodes and edges. Pure, no React.
 * Hiding an entity type removes its nodes and every edge touching them. Hiding a relationship type
 * removes only those edges; nodes stay (R-4.6). Layout is computed once over the full graph (all
 * entities and relationships), then filters are applied, so toggling a filter never moves the
 * remaining nodes. Overrides replace the computed position of the nodes they name.
 *
 * The layout only depends on the world, so callers that re-run `toFlow` for filter, selection or
 * override changes can compute it once with `layoutWorld` and pass it in (P5.8).
 */
import { buildGraph, compareKeys, type GraphIndex, type GraphInput } from '../../core/graph';
import type { ValidationError } from '../../core/result/errors';
import { ok, type Result } from '../../core/result/result';
import { computeLayout, NODE_HEIGHT, NODE_WIDTH } from './layout';
import type { FlowEdge, FlowGraph, FlowNode, FlowViewState, LayoutOverrides } from './types';
import { scenarioNodeState, type ScenarioStyling } from './scenarioStyling';

export type WorldLayout = ReadonlyMap<string, readonly [number, number]>;

/** Layered layout of every entity and relationship in the world, ignoring filters. */
export function layoutWorld(world: GraphInput): Result<WorldLayout, ValidationError> {
  const built = buildGraph(world);
  if (!built.ok) return built;
  return ok(layoutIndex(built.value.index));
}

function layoutIndex(index: GraphIndex): WorldLayout {
  return computeLayout(
    [...index.entityKeys],
    index.relationshipKeys.flatMap((k) => {
      const r = index.relationships.get(k);
      return r ? [{ key: r.key, source: r.source, destination: r.destination }] : [];
    }),
  );
}

export function toFlow(
  world: GraphInput,
  overrides: LayoutOverrides | null,
  view: FlowViewState,
  /** Scenario styling only adds data; positions and filters never depend on it. */
  scenario: ScenarioStyling | null,
  /** Result of `layoutWorld` for this world. Computed here when omitted. */
  layout?: WorldLayout,
): Result<FlowGraph, ValidationError> {
  const built = buildGraph(world);
  if (!built.ok) return built;
  const { index } = built.value;

  const computed = layout ?? layoutIndex(index);

  const nodeKeys = index.entityKeys.filter((k) => {
    const e = index.entities.get(k);
    return e !== undefined && !view.hiddenEntityTypes.has(e.type);
  });
  const visible = new Set(nodeKeys);
  const rels = index.relationshipKeys.flatMap((k) => {
    const r = index.relationships.get(k);
    if (!r || view.hiddenRelationshipTypes.has(r.type)) return [];
    if (!visible.has(r.source) || !visible.has(r.destination)) return [];
    return [r];
  });

  const positions = overrides?.positions ?? {};

  const nodes: FlowNode[] = nodeKeys.sort(compareKeys).flatMap((k) => {
    const e = index.entities.get(k);
    if (!e) return [];
    const moved = Object.prototype.hasOwnProperty.call(positions, k) ? positions[k] : undefined;
    const p = moved ?? computed.get(k) ?? [0, 0];
    return [
      {
        id: k,
        type: 'entity' as const,
        position: { x: p[0], y: p[1] },
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        selected: view.selectedEntityKey === k,
        data: {
          entityKey: k,
          entityType: e.type,
          typeLabel: e.typeLabel,
          name: e.name,
          ...(scenario ? { scenarioState: scenarioNodeState(scenario, k) } : {}),
        },
      },
    ];
  });
  const edges: FlowEdge[] = rels.map((r) => ({
    id: r.key,
    source: r.source,
    target: r.destination,
    selected: view.selectedRelationshipKey === r.key,
    data: {
      relationshipKey: r.key,
      relationshipType: r.type,
      typeLabel: r.typeLabel,
      ...(scenario ? { scenarioAffected: scenario.affectedEdges.has(r.key) } : {}),
    },
  }));
  return ok({ nodes, edges });
}
