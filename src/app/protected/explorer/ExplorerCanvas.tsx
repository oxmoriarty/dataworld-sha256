import '@xyflow/react/dist/style.css';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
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
  layoutWorld,
  recordMove,
  type ScenarioNodeState,
  resetAll,
  resetFilters,
  scenarioStyling,
  toFlow,
  toggleEntityType,
  toggleRelationshipType,
  type LayoutTracking,
} from '../../../adapters/flow';
import { buildGraph } from '../../../core/graph';
import { differingNodes } from '../../../core/layout';
import type { StoredLayout, World } from '../../../core/model/types';
import type { Result } from '../../../core/result';
import type { ScenarioResult } from '../../../core/simulation';
import {
  resetLayout as resetLayoutWithRebase,
  restorePrevious,
  saveMoves,
  type LayoutSaveOutcome,
} from '../../../services/layout/saveLayout';
import type { LayoutRepository, ProvenanceRepository } from '../../../services/repositories';
import { useWorldProvenance } from '../provenance/useWorldProvenance';
import { navigate, useLocation } from '../../router/history';
import { provenanceHref } from '../../worlds/provenanceParams';
import { EntityInspector } from '../inspector/EntityInspector';
import { buildInspectorModel } from '../inspector/inspectorModel';
import { EntityNode } from './EntityNode';
import { entityKeyFromSearch } from '../../worlds/entityParam';
import { ExplorerFilters } from './ExplorerFilters';
import { ExplorerHelp } from './ExplorerHelp';
import { ExplorerSearch } from './ExplorerSearch';
import { Legend } from './Legend';
import { buildTypeStyles } from './palette';
import { RelationshipEdge } from './RelationshipEdge';
import { TypeStylesContext } from './TypeStylesContext';

/** The minimap is drawn only up to this many nodes (design 8). */
export const MINIMAP_MAX_NODES = 1000;

/**
 * Above this many rendered nodes (after filters) the Explorer asks for a filter instead of
 * drawing (R-4.10). A technical safeguard for browser rendering: the same for every user and
 * world, never a limit on world size, saving or exporting.
 */
export const RENDER_THRESHOLD = 2000;

const NODE_TYPES = { entity: EntityNode };
const EDGE_TYPES = { rel: RelationshipEdge };
const ARROW = { type: MarkerType.ArrowClosed, color: '#475569' } as const;
const FIT_VIEW_OPTIONS = { padding: 0.15 } as const;

const joinKeys = (keys: ReadonlySet<string>): string => [...keys].sort().join(',');

const SCENARIO_ARIA: Readonly<Record<ScenarioNodeState, string>> = {
  baseline: '',
  disrupted: ', disrupted',
  affected: ', affected',
  retains: ', affected, still has a path from a source entity',
};

const scenarioAriaLabel = (name: string, typeLabel: string, state?: ScenarioNodeState): string =>
  `${name}, ${typeLabel}${state ? SCENARIO_ARIA[state] : ''}`;

const nameOf = (world: World, key: string): string =>
  world.entities.find((e) => e.key === key)?.name ?? key;

/** Zoom used when centring on a search result: the current zoom, but never below this. */
export const CENTRE_MIN_ZOOM = 1;
export const CENTRE_DURATION_MS = 300;

const LAYOUT_CHANGED_ELSEWHERE = 'Layout changed elsewhere. Reload to merge.';

export interface ExplorerCanvasProps {
  readonly world: World;
  /** Where moved nodes are saved. Without it, moves only last while the canvas is open. */
  readonly layouts?: LayoutRepository;
  /** Where the inspector reads the entity's provenance records. Without it the section is not loaded. */
  readonly provenance?: Pick<ProvenanceRepository, 'listEvents'>;
  /**
   * The scenario run to show, or null for baseline styling. Styling only adds classes and data:
   * the layout is not computed again when it changes.
   */
  readonly scenario?: ScenarioResult | null;
  /** Which compare view is chosen while a run exists. Only reported as a data attribute. */
  readonly compareView?: 'original' | 'simulated';
}

export function ExplorerCanvas({
  world,
  layouts,
  provenance,
  scenario = null,
  compareView,
}: ExplorerCanvasProps) {
  return (
    <ReactFlowProvider>
      <ExplorerCanvasInner
        key={world.id}
        world={world}
        layouts={layouts}
        provenance={provenance}
        scenario={scenario}
        compareView={compareView}
      />
    </ReactFlowProvider>
  );
}

function ExplorerCanvasInner({
  world,
  layouts,
  provenance,
  scenario = null,
  compareView,
}: ExplorerCanvasProps) {
  const { setCenter, getZoom } = useReactFlow();
  const worldProvenance = useWorldProvenance(provenance, world.id);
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
  /** The layout before the latest saved change, for "Restore previous layout". */
  const [previous, setPrevious] = useState<StoredLayout['previous']>(undefined);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [layoutNotice, setLayoutNotice] = useState<string | null>(null);
  const handleSaved = useCallback((result: Result<StoredLayout>) => {
    if (!alive.current) return;
    if (!result.ok) {
      setLayoutError(
        result.error.kind === 'conflict'
          ? LAYOUT_CHANGED_ELSEWHERE
          : 'Layout changes could not be saved.',
      );
      return;
    }
    setLayoutError(null);
    setPrevious(result.value.previous);
    return result.value;
  }, []);
  /** The result of a save with rebase. Returns the saved layout, or reports why there is none. */
  const handleOutcome = useCallback((outcome: LayoutSaveOutcome) => {
    if (!alive.current) return;
    if (outcome.kind === 'saved') {
      setLayoutError(null);
      setPrevious(outcome.layout.previous);
      return outcome.layout;
    }
    setLayoutError(
      outcome.kind === 'changed_elsewhere'
        ? LAYOUT_CHANGED_ELSEWHERE
        : 'Layout changes could not be saved.',
    );
    return undefined;
  }, []);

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
  // Search only offers entities that are currently visible (hidden ones are excluded).
  const searchable = useMemo(
    () => world.entities.filter((e) => !filters.hiddenEntityTypes.has(e.type)),
    [world, filters.hiddenEntityTypes],
  );
  // Above the render threshold nothing is laid out or drawn, so the panel appears at once.
  const tooLarge = searchable.length > RENDER_THRESHOLD;
  // The layout depends only on the world, so filters, selection and drags reuse it. A world above
  // the threshold is never laid out whole: once filters bring it under, only the shown entities
  // are laid out, so the remaining nodes may move when entity type filters change.
  const wholeWorldTooLarge = world.entities.length > RENDER_THRESHOLD;
  const layout = useMemo(() => {
    if (tooLarge) return null;
    if (!wholeWorldTooLarge) return layoutWorld(world);
    const shown = new Set(searchable.map((e) => e.key));
    return layoutWorld({
      entities: searchable,
      relationships: world.relationships.filter(
        (r) => shown.has(r.source) && shown.has(r.destination),
      ),
    });
  }, [tooLarge, wholeWorldTooLarge, world, searchable]);
  const styling = useMemo(() => (scenario ? scenarioStyling(scenario) : null), [scenario]);
  // Sorted once per styling, not on every canvas render (the sets can hold thousands of keys).
  const stylingKeys = useMemo(
    () =>
      styling
        ? {
            disrupted: joinKeys(styling.disrupted),
            affected: joinKeys(styling.affected),
            retains: joinKeys(styling.retains),
            affectedEdges: joinKeys(styling.affectedEdges),
          }
        : null,
    [styling],
  );
  const graph = useMemo(() => {
    if (!layout) return null;
    if (!layout.ok) return layout;
    return toFlow(world, overrides, filters, styling, layout.value);
  }, [layout, world, overrides, filters, styling]);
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
      graph?.ok
        ? graph.value.nodes.map((n) => ({
            id: n.id,
            type: 'entity',
            position: { x: n.position.x, y: n.position.y },
            width: n.width,
            height: n.height,
            selected: n.selected,
            ariaLabel: scenarioAriaLabel(n.data.name, n.data.typeLabel, n.data.scenarioState),
            // dw-* scenario classes are selector hooks for tests only; styling is inline.
            className: n.data.scenarioState ? `dw-${n.data.scenarioState}` : undefined,
            data: n.data,
          }))
        : [],
    [graph],
  );
  const baseEdges = useMemo<Edge[]>(
    () =>
      graph?.ok
        ? graph.value.edges.map((e) => ({
            id: e.id,
            type: 'rel',
            source: e.source,
            target: e.target,
            selected: e.selected,
            markerEnd: ARROW,
            className: e.data.scenarioAffected === true ? 'dw-affected-edge' : undefined,
            data: e.data,
          }))
        : [],
    [graph],
  );

  // Selection is separate from layout: positions come from baseNodes and never change here.
  // The index covers only visible entities and relationships, so highlights match the screen.
  const index = useMemo(() => {
    if (tooLarge) return null;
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
  }, [tooLarge, world, searchable, filters.hiddenRelationshipTypes]);
  const visibleKeys = useMemo(() => new Set(searchable.map((e) => e.key)), [searchable]);
  // An `entity` query parameter (from a report link) selects that entity on open, and again when
  // the query changes while open. Unknown keys are ignored. Selection and the inspector use the
  // whole world, so this also works when the canvas is not drawn.
  const { search } = useLocation();
  const worldKeys = useMemo(() => new Set(world.entities.map((e) => e.key)), [world]);
  const [selectedKey, setSelectedKey] = useState<string | null>(() =>
    entityKeyFromSearch(search, worldKeys),
  );
  const [seenSearch, setSeenSearch] = useState(search);
  const [centreRequest, setCentreRequest] = useState(() => {
    const key = entityKeyFromSearch(search, worldKeys);
    return { id: key === null ? 0 : 1, key };
  });
  if (seenSearch !== search) {
    setSeenSearch(search);
    const key = entityKeyFromSearch(search, worldKeys);
    if (key !== null) {
      setSelectedKey(key);
      setCentreRequest((r) => ({ id: r.id + 1, key }));
    }
  }
  // The inspector reads the whole world, so it works when the canvas is not drawn.
  const fullIndex = useMemo(() => {
    const built = buildGraph(world);
    return built.ok ? built.value.index : null;
  }, [world]);
  const inspectorModel = useMemo(
    () =>
      fullIndex && selectedKey !== null
        ? buildInspectorModel(fullIndex, selectedKey, scenario)
        : null,
    [fullIndex, selectedKey, scenario],
  );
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
        className: [selected ? 'dw-selected' : lit ? 'dw-neighbour' : 'dw-dimmed', n.className]
          .filter(Boolean)
          .join(' '),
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
        className: [lit ? 'dw-highlighted' : 'dw-dimmed', e.className].filter(Boolean).join(' '),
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
  // Centre once the nodes are measured, so the initial fit does not move the view away again.
  const nodesInitialized = useNodesInitialized();
  const centred = useRef(0);
  useEffect(() => {
    const { id, key } = centreRequest;
    if (key === null || centred.current === id) return;
    const n = baseNodes.find((b) => b.id === key);
    if (!n) {
      if (tooLarge) centred.current = id;
      return;
    }
    if (!nodesInitialized) return;
    centred.current = id;
    void setCenter(
      n.position.x + (n.width ?? NODE_WIDTH) / 2,
      n.position.y + (n.height ?? NODE_HEIGHT) / 2,
      { zoom: Math.max(getZoom(), CENTRE_MIN_ZOOM), duration: CENTRE_DURATION_MS },
    );
  }, [centreRequest, baseNodes, nodesInitialized, tooLarge, setCenter, getZoom]);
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
        const saved = handleOutcome(
          await saveMoves(layouts, world.id, snapshot, trackingRef.current.baseRevision),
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
    [layouts, world.id, enqueue, handleOutcome, setTracking],
  );
  const onResetLayout = useCallback(() => {
    const had = hasOverrides(trackingRef.current);
    setTracking(resetAll(trackingRef.current));
    setDragging({});
    if (!layouts || !had) return;
    enqueue(async () => {
      const saved = handleOutcome(
        await resetLayoutWithRebase(layouts, world.id, trackingRef.current.baseRevision),
      );
      if (!saved) return;
      setTracking(applySaved(trackingRef.current, saved));
    });
  }, [layouts, world.id, enqueue, handleOutcome, setTracking]);
  const differing = useMemo(
    () => (previous ? differingNodes(tracking.baseOverrides, previous.positions) : []),
    [tracking.baseOverrides, previous],
  );
  const onRestorePrevious = useCallback(() => {
    setRestoreOpen(false);
    if (!layouts) return;
    enqueue(async () => {
      const outcome = await restorePrevious(layouts, world.id, trackingRef.current.baseRevision);
      const saved = handleOutcome(outcome);
      if (!saved) {
        if (outcome.kind === 'changed_elsewhere') {
          // Nothing was written. Show the current layout, so a new confirmation can follow.
          const current = await layouts.getLayout(world.id);
          if (current.ok && alive.current) {
            setPrevious(current.value.previous);
            setTracking({
              ...applySaved(trackingRef.current, current.value),
              localMoves: trackingRef.current.localMoves,
            });
          }
        }
        return;
      }
      setTracking({
        ...applySaved(trackingRef.current, saved),
        localMoves: trackingRef.current.localMoves,
      });
      setLayoutNotice('Previous layout restored.');
    });
  }, [layouts, world.id, enqueue, handleOutcome, setTracking]);
  const onPaneClick = useCallback(() => {
    setSelectedKey(null);
  }, []);

  if (graph && !graph.ok) {
    return <p role="alert">This world cannot be drawn: {graph.error.message}</p>;
  }

  return (
    <TypeStylesContext.Provider value={styles}>
      <div className="space-y-3">
        <p data-testid="canvas-counts" className="text-sm text-fg-muted">
          {tooLarge
            ? `Not drawn: ${String(searchable.length)} entities match the current filters.`
            : `Showing ${String(nodes.length)} entities and ${String(edges.length)} relationships.`}
          {!tooLarge &&
          (nodes.length !== world.entities.length || edges.length !== world.relationships.length)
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
            : inspectorModel
              ? `Selected ${inspectorModel.name}. Press Escape to clear.`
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
          {layouts && (
            <button
              type="button"
              onClick={() => {
                setLayoutNotice(null);
                setRestoreOpen(true);
              }}
              disabled={previous === undefined}
              className="rounded-md border border-border px-3 py-1 text-sm disabled:opacity-50"
            >
              Restore previous layout
            </button>
          )}
          <ExplorerHelp />
          <span className="text-sm text-fg-muted">Drag a node with the pointer to move it.</span>
        </div>
        {layoutError && <p role="alert">{layoutError}</p>}
        {layoutNotice && <p role="status">{layoutNotice}</p>}
        {restoreOpen && previous && (
          <div
            role="group"
            aria-label="Restore previous layout"
            data-testid="restore-layout"
            className="space-y-2 rounded-md border border-border bg-surface-subtle p-3"
          >
            <p>
              Restoring the previous layout changes the position of {differing.length}{' '}
              {differing.length === 1 ? 'node' : 'nodes'}. The layout you have now is kept as the
              previous layout, so you can undo this.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onRestorePrevious}
                className="rounded-md border border-border px-3 py-1 text-sm"
              >
                Restore
              </button>
              <button
                type="button"
                onClick={() => {
                  setRestoreOpen(false);
                }}
                className="rounded-md border border-border px-3 py-1 text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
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
        {tooLarge ? (
          <div
            data-testid="explorer-too-large"
            role="region"
            aria-labelledby="too-large-title"
            className="space-y-2 rounded-md border border-border bg-surface-subtle p-4"
          >
            <h3 id="too-large-title" className="font-semibold">
              Too large to draw, apply a filter
            </h3>
            <p className="max-w-prose text-sm">
              {String(searchable.length)} entities match the current filters. The Explorer draws up
              to {String(RENDER_THRESHOLD)} entities at a time. Hide some entity types above to
              bring the count down, and the graph is drawn. Laying out a large selection takes time,
              and the page can stop responding for a while. A few hundred entities draw in seconds;
              2,000 can take minutes.
            </p>
            <p className="max-w-prose text-sm text-fg-muted">
              This is a rendering safeguard for the browser, the same for everyone. It is not a
              limit on world size. Your world is complete. Saving and exporting are not affected.
            </p>
          </div>
        ) : (
          <div
            data-testid="explorer-canvas"
            onKeyDown={onCanvasKeyDown}
            data-moved-nodes={Object.keys(overrides.positions).length}
            data-selected-key={highlight?.selectedKey ?? ''}
            data-highlighted-nodes={highlight ? highlight.nodeKeys.size : 0}
            data-highlighted-edges={highlight ? highlight.edgeKeys.size : 0}
            data-scenario-active={styling ? 'true' : 'false'}
            data-compare-view={compareView}
            data-disrupted-keys={stylingKeys?.disrupted ?? ''}
            data-affected-keys={stylingKeys?.affected ?? ''}
            data-retains-keys={stylingKeys?.retains ?? ''}
            data-affected-edges={stylingKeys?.affectedEdges ?? ''}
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
        )}
        <Legend styles={styles} scenario={styling !== null} />
        <EntityInspector
          model={inspectorModel}
          provenance={provenance ? worldProvenance : undefined}
          onSelect={onChoose}
          isHidden={(k) => !visibleKeys.has(k)}
          onCreateProvenanceRecord={(key) => {
            navigate(provenanceHref('entity_state_change', key));
          }}
        />
      </div>
    </TypeStylesContext.Provider>
  );
}
