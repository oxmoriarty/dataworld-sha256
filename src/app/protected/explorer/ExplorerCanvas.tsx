import '@xyflow/react/dist/style.css';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EMPTY_VIEW_STATE,
  NODE_HEIGHT,
  NODE_WIDTH,
  computeHighlight,
  toFlow,
} from '../../../adapters/flow';
import { buildGraph } from '../../../core/graph';
import type { World } from '../../../core/model/types';
import { EntityNode } from './EntityNode';
import { ExplorerSearch } from './ExplorerSearch';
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

const nameOf = (world: World, key: string): string =>
  world.entities.find((e) => e.key === key)?.name ?? key;

/** Zoom used when centring on a search result: the current zoom, but never below this. */
export const CENTRE_MIN_ZOOM = 1;
export const CENTRE_DURATION_MS = 300;

export function ExplorerCanvas({ world }: { world: World }) {
  return (
    <ReactFlowProvider>
      <ExplorerCanvasInner world={world} />
    </ReactFlowProvider>
  );
}

function ExplorerCanvasInner({ world }: { world: World }) {
  const { setCenter, getZoom } = useReactFlow();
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

  const baseNodes = useMemo<Node[]>(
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
  const baseEdges = useMemo<Edge[]>(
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

  // Selection is separate from layout: positions come from baseNodes and never change here.
  const index = useMemo(() => {
    const built = buildGraph(world);
    return built.ok ? built.value.index : null;
  }, [world]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const highlight = useMemo(
    () => (index ? computeHighlight(index, selectedKey) : null),
    [index, selectedKey],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const t = e.target;
      // Escape typed in a text field belongs to that field (for example the search box).
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      setSelectedKey(null);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const nodes = useMemo<Node[]>(() => {
    if (!highlight) return baseNodes;
    return baseNodes.map((n) => {
      const selected = n.id === highlight.selectedKey;
      const lit = highlight.nodeKeys.has(n.id);
      return {
        ...n,
        selected,
        className: selected ? 'dw-selected' : lit ? 'dw-neighbour' : 'dw-dimmed',
        data: { ...n.data, dimmed: !lit },
      };
    });
  }, [baseNodes, highlight]);
  const edges = useMemo<Edge[]>(() => {
    if (!highlight) return baseEdges;
    return baseEdges.map((e) => {
      const lit = highlight.edgeKeys.has(e.id);
      return {
        ...e,
        className: lit ? 'dw-highlighted' : 'dw-dimmed',
        data: { ...e.data, dimmed: !lit },
      };
    });
  }, [baseEdges, highlight]);

  const onNodeClick = useCallback((_: unknown, node: Node) => {
    setSelectedKey(node.id);
  }, []);
  const onChoose = useCallback(
    (key: string) => {
      setSelectedKey(key);
      const n = baseNodes.find((b) => b.id === key);
      if (!n) return;
      void setCenter(
        n.position.x + (n.width ?? NODE_WIDTH) / 2,
        n.position.y + (n.height ?? NODE_HEIGHT) / 2,
        { zoom: Math.max(getZoom(), CENTRE_MIN_ZOOM), duration: CENTRE_DURATION_MS },
      );
    },
    [baseNodes, setCenter, getZoom],
  );
  const onPaneClick = useCallback(() => {
    setSelectedKey(null);
  }, []);

  if (!graph.ok) {
    return <p role="alert">This world cannot be drawn: {graph.error.message}</p>;
  }

  return (
    <TypeStylesContext.Provider value={styles}>
      <div className="space-y-3">
        <p data-testid="canvas-counts" className="text-sm text-fg-muted">
          Showing {nodes.length} entities and {edges.length} relationships.
        </p>
        <p
          data-testid="selection-status"
          role="status"
          aria-live="polite"
          className="text-sm text-fg-muted"
        >
          {highlight
            ? `Selected ${nameOf(world, highlight.selectedKey)}, ${String(highlight.neighbourCount)} ${highlight.neighbourCount === 1 ? 'neighbour' : 'neighbours'} highlighted. Press Escape to clear.`
            : 'No entity selected.'}
        </p>
        <ExplorerSearch entities={world.entities} onChoose={onChoose} />
        <div
          data-testid="explorer-canvas"
          data-selected-key={highlight?.selectedKey ?? ''}
          data-highlighted-nodes={highlight ? highlight.nodeKeys.size : 0}
          data-highlighted-edges={highlight ? highlight.edgeKeys.size : 0}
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
            onNodeClick={onNodeClick}
            onPaneClick={onPaneClick}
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
