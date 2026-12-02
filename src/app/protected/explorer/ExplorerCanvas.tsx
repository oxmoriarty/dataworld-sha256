import '@xyflow/react/dist/style.css';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import { useCallback, useMemo } from 'react';
import { EMPTY_VIEW_STATE, toFlow } from '../../../adapters/flow';
import type { World } from '../../../core/model/types';
import { EntityNode } from './EntityNode';
import { Legend } from './Legend';
import { buildTypeStyles } from './palette';
import { RelationshipEdge } from './RelationshipEdge';
import { TypeStylesContext } from './TypeStylesContext';

/** The minimap is drawn only up to this many nodes (design 8). */
export const MINIMAP_MAX_NODES = 1000;

const NODE_TYPES = { entity: EntityNode };
const EDGE_TYPES = { rel: RelationshipEdge };
const ARROW = { type: MarkerType.ArrowClosed, color: '#475569' } as const;
const FIT_VIEW_OPTIONS = { padding: 0.15 } as const;

export function ExplorerCanvas({ world }: { world: World }) {
  const graph = useMemo(() => toFlow(world, null, EMPTY_VIEW_STATE, null), [world]);
  const styles = useMemo(() => {
    const types = new Map<string, string>();
    for (const e of world.entities) types.set(e.type, e.typeLabel);
    return buildTypeStyles(types);
  }, [world]);

  const minimapColor = useCallback(
    (n: Node): string => {
      const type = (n.data as { entityType?: string }).entityType;
      return (type ? styles.get(type)?.color.ink : undefined) ?? '#475569';
    },
    [styles],
  );

  const nodes = useMemo<Node[]>(
    () =>
      graph.ok
        ? graph.value.nodes.map((n) => ({
            id: n.id,
            type: 'entity',
            position: { x: n.position.x, y: n.position.y },
            width: n.width,
            height: n.height,
            selected: n.selected,
            ariaLabel: `${n.data.name}, ${n.data.typeLabel}`,
            data: n.data,
          }))
        : [],
    [graph],
  );
  const edges = useMemo<Edge[]>(
    () =>
      graph.ok
        ? graph.value.edges.map((e) => ({
            id: e.id,
            type: 'rel',
            source: e.source,
            target: e.target,
            selected: e.selected,
            markerEnd: ARROW,
            data: e.data,
          }))
        : [],
    [graph],
  );

  if (!graph.ok) {
    return <p role="alert">This world cannot be drawn: {graph.error.message}</p>;
  }

  return (
    <TypeStylesContext.Provider value={styles}>
      <div className="space-y-3">
        <p data-testid="canvas-counts" className="text-sm text-fg-muted">
          Showing {nodes.length} entities and {edges.length} relationships.
        </p>
        <div
          data-testid="explorer-canvas"
          className="h-[60vh] min-h-80 rounded-md border border-border bg-surface-subtle"
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            minZoom={0.05}
            maxZoom={2}
            onlyRenderVisibleElements
            proOptions={{ hideAttribution: true }}
          >
            <Background />
            <Controls showInteractive={false} />
            {nodes.length <= MINIMAP_MAX_NODES && (
              <MiniMap pannable zoomable ariaLabel="Minimap" nodeColor={minimapColor} />
            )}
          </ReactFlow>
        </div>
        <Legend styles={styles} />
      </div>
    </TypeStylesContext.Provider>
  );
}
