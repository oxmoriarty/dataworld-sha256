/** Pure data types for the flow adapter (design 3, R-4.1, R-4.2). No React, no DOM. */

/** Manually moved nodes only: entity key to [x, y] (top-left, flow coordinates). */
export type LayoutPositions = Readonly<Record<string, readonly [number, number]>>;

export interface LayoutOverrides {
  readonly positions: LayoutPositions;
}

export interface FlowViewState {
  /** Entity types whose nodes, and every edge touching them, are removed. */
  readonly hiddenEntityTypes: ReadonlySet<string>;
  /** Relationship types whose edges are hidden. Nodes are kept. */
  readonly hiddenRelationshipTypes: ReadonlySet<string>;
  readonly selectedEntityKey: string | null;
  readonly selectedRelationshipKey: string | null;
}

/** Four visibly distinct states while a scenario is shown (R-4.8 AC1). */
export type ScenarioNodeState = 'baseline' | 'disrupted' | 'affected' | 'retains';

export interface FlowNodeData extends Record<string, unknown> {
  readonly entityKey: string;
  readonly entityType: string;
  readonly typeLabel: string;
  readonly name: string;
  /** Present only while a scenario is shown. */
  readonly scenarioState?: ScenarioNodeState;
}

export interface FlowNode {
  readonly id: string;
  readonly type: 'entity';
  readonly position: { readonly x: number; readonly y: number };
  readonly width: number;
  readonly height: number;
  readonly selected: boolean;
  readonly data: FlowNodeData;
}

export interface FlowEdgeData extends Record<string, unknown> {
  readonly relationshipKey: string;
  readonly relationshipType: string;
  readonly typeLabel: string;
  /** True only while a scenario is shown and this relationship is affected (R-4.8 AC2). */
  readonly scenarioAffected?: boolean;
}

export interface FlowEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly selected: boolean;
  readonly data: FlowEdgeData;
}

export interface FlowGraph {
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
}

export const EMPTY_VIEW_STATE: FlowViewState = {
  hiddenEntityTypes: new Set(),
  hiddenRelationshipTypes: new Set(),
  selectedEntityKey: null,
  selectedRelationshipKey: null,
};
