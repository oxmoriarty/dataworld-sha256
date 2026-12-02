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
  type OnNodesChange,
} from '@xyflow/react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EMPTY_TRACKING,
  EMPTY_VIEW_STATE,
  NODE_HEIGHT,
  NODE_WIDTH,
  applySaved,
  computeHighlight,
  countTypes,
  effectiveOverrides,
  hasOverrides,
  recordMove,
  resetAll,
  resetFilters,
  toFlow,
  toggleEntityType,
  toggleRelationshipType,
  type LayoutTracking,
} from '../../../adapters/flow';
import { buildGraph } from '../../../core/graph';
import type { World } from '../../../core/model/types';
import type { Result } from '../../../core/result';
import type { LayoutRepository } from '../../../services/repositories';
import { EntityNode } from './EntityNode';
import { ExplorerFilters } from './ExplorerFilters';
import { ExplorerHelp } from './ExplorerHelp';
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

export interface ExplorerCanvasProps {
  readonly world: World;
  /** Where moved nodes are saved. Without it, moves only last while the canvas is open. */
  readonly layouts?: LayoutRepository;
}

export function ExplorerCanvas({ world, layouts }: ExplorerCanvasProps) {
  return (
    <ReactFlowProvider>
      <ExplorerCanvasInner key={world.id} world={world} layouts={layouts} />
    </ReactFlowProvider>
  );
}

function ExplorerCanvasInner({ world, layouts }: ExplorerCanvasProps) {
  const { setCenter, getZoom } = useReactFlow();
  const [filters, setFilters] = useState(EMPTY_VIEW_STATE);
  const counts = useMemo(() => countTypes(world), [world]);
  const [tracking, setTrackingState] = useState<LayoutTracking>(EMPTY_TRACKING);
  const trackingRef = useRef<LayoutTracking>(EMPTY_TRACKING);
  const setTracking = useCallback((next: LayoutTracking) => {
    trackingRef.current = next;
    setTrackingState(next);
  }, []);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  // Positions of nodes being dragged right now. Committed to `tracking` when the drag stops.
  const [dragging, setDragging] = useState<Readonly<Record<string, { x: number; y: number }>>>({});
  const queue = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Saves run one at a time so each uses the revision returned by the previous one.
  const enqueue = useCallback((task: () => Promise<void>) => {
    queue.current = queue.current.then(task).catch(() => {
      if (alive.current) setLayoutError('Layout changes could not be saved.');
    });
  }, []);
  const handleSaved = useCallback(
    (result: Result<{ revision: number; positions: LayoutTracking['baseOverrides'] }>) => {
      if (!alive.current) return;
      if (!result.ok) {
        setLayoutError(
          result.error.kind === 'conflict'
            ? 'The layout changed elsewhere. Reload the page to see the latest layout.'
            : 'Layout changes could not be saved.',
        );
        return;
      }
      setLayoutError(null);
      return result.value;
    },
    [],
  );

  useEffect(() => {
    if (!layouts) return;
    let live = true;
    void layouts.getLayout(world.id).then((result) => {
      if (!live) return;
      const saved = handleSaved(result);
      // Moves made before the load finished stay on top of the saved layout.
      if (saved)
        setTracking({
          ...applySaved(trackingRef.current, saved),
          localMoves: trackingRef.current.localMoves,
        });
    });
    return () => {
      live = false;
    };
  }, [layouts, world.id, handleSaved, setTracking]);

  // Layout is computed over the full graph inside toFlow, so filtering never moves nodes.
  // Overrides sit on top of the computed layout, so they survive filtering and selection.
  const overrides = useMemo(() => effectiveOverrides(tracking), [tracking]);
  const graph = useMemo(() => toFlow(world, overrides, filters, null), [world, overrides, filters]);
  // Search only offers entities that are currently visible (hidden ones are excluded).
  const searchable = useMemo(
    () => world.entities.filter((e) => !filters.hiddenEntityTypes.has(e.type)),
    [world, filters.hiddenEntityTypes],
  );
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
  // The index covers only visible entities and relationships, so highlights match the screen.
  const index = useMemo(() => {
    const visible = new Set(searchable.map((e) => e.key));
    const built = buildGraph({
      ...world,
      entities: searchable,
      relationships: world.relationships.filter(
        (r) =>
          !filters.hiddenRelationshipTypes.has(r.type) &&
          visible.has(r.source) &&
          visible.has(r.destination),
      ),
    });
    return built.ok ? built.value.index : null;
  }, [world, searchable, filters.hiddenRelationshipTypes]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const highlight = useMemo(
    () => (index ? computeHighlight(index, selectedKey) : null),
    [index, selectedKey],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Escape typed in a text field belongs to that field (for example the search box).
      // Checkboxes and radios have no Escape behaviour, so Escape there clears the selection.
      const t = e.target;
      if (t instanceof HTMLTextAreaElement) return;
      if (t instanceof HTMLInputElement && t.type !== 'checkbox' && t.type !== 'radio') return;
      setSelectedKey(null);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const movedNodes = useMemo<Node[]>(
    () =>
      Object.keys(dragging).length === 0
        ? baseNodes
        : baseNodes.map((n) => {
            const p = dragging[n.id];
            return p ? { ...n, position: p } : n;
          }),
    [baseNodes, dragging],
  );
  const nodes = useMemo<Node[]>(() => {
    if (!highlight) return movedNodes;
    return movedNodes.map((n) => {
      const selected = n.id === highlight.selectedKey;
      const lit = highlight.nodeKeys.has(n.id);
      return {
        ...n,
        selected,
        className: selected ? 'dw-selected' : lit ? 'dw-neighbour' : 'dw-dimmed',
        data: { ...n.data, dimmed: !lit },
      };
    });
  }, [movedNodes, highlight]);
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

  // React Flow focuses nodes and handles Enter and Space itself, but only in its own store.
  // This keeps our selection in step, and returns focus to the node (React Flow blurs it).
  const onCanvasKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!(e.target instanceof HTMLElement)) return;
    const el = e.target.closest<HTMLElement>('.react-flow__node');
    const id = el?.dataset.id;
    if (!el || !id || e.target !== el) return;
    e.preventDefault();
    setSelectedKey(id);
    el.focus();
  }, []);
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
  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    for (const c of changes) {
      if (c.type === 'position' && c.dragging === true && c.position) {
        const { id, position } = c;
        setDragging((d) => ({ ...d, [id]: { x: position.x, y: position.y } }));
      }
    }
  }, []);
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      setDragging({});
      setTracking(recordMove(trackingRef.current, node.id, [node.position.x, node.position.y]));
      if (!layouts) return;
      enqueue(async () => {
        const snapshot = trackingRef.current.localMoves;
        if (Object.keys(snapshot).length === 0) return;
        const saved = handleSaved(
          await layouts.applyLayout(world.id, snapshot, trackingRef.current.baseRevision),
        );
        if (!saved) return;
        // Moves made while saving stay pending on top of the saved layout.
        const current = trackingRef.current.localMoves;
        let next = applySaved(trackingRef.current, saved);
        for (const [key, pos] of Object.entries(current)) {
          if (snapshot[key] !== pos) next = recordMove(next, key, pos);
        }
        setTracking(next);
      });
    },
    [layouts, world.id, enqueue, handleSaved, setTracking],
  );
  const onResetLayout = useCallback(() => {
    const had = hasOverrides(trackingRef.current);
    setTracking(resetAll(trackingRef.current));
    setDragging({});
    if (!layouts || !had) return;
    enqueue(async () => {
      const saved = handleSaved(
        await layouts.resetLayout(world.id, trackingRef.current.baseRevision),
      );
      if (!saved) return;
      setTracking(applySaved(trackingRef.current, saved));
    });
  }, [layouts, world.id, enqueue, handleSaved, setTracking]);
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
          {nodes.length !== world.entities.length || edges.length !== world.relationships.length
            ? ` Filtered from ${String(world.entities.length)} entities and ${String(world.relationships.length)} relationships.`
            : ''}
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
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onResetLayout}
            disabled={!hasOverrides(tracking)}
            className="rounded-md border border-border px-3 py-1 text-sm disabled:opacity-50"
          >
            Reset layout
          </button>
          <ExplorerHelp />
          <span className="text-sm text-fg-muted">Drag a node with the pointer to move it.</span>
        </div>
        {layoutError && <p role="alert">{layoutError}</p>}
        <ExplorerSearch entities={searchable} onChoose={onChoose} />
        <ExplorerFilters
          counts={counts}
          hiddenEntityTypes={filters.hiddenEntityTypes}
          hiddenRelationshipTypes={filters.hiddenRelationshipTypes}
          onToggleEntityType={(t) => {
            // Hiding the selected entity's type clears the selection.
            if (
              selectedKey !== null &&
              world.entities.some((e) => e.key === selectedKey && e.type === t)
            ) {
              setSelectedKey(null);
            }
            setFilters((v) => toggleEntityType(v, t));
          }}
          onToggleRelationshipType={(t) => {
            setFilters((v) => toggleRelationshipType(v, t));
          }}
          onShowAll={() => {
            setFilters(resetFilters);
          }}
        />
        <div
          data-testid="explorer-canvas"
          onKeyDown={onCanvasKeyDown}
          data-moved-nodes={Object.keys(overrides.positions).length}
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
            nodesDraggable
            nodesFocusable
            edgesFocusable={false}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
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
