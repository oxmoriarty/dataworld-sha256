/** Deterministic layered layout over dagre, left to right (design 1.2). Pure: no React, no DOM. */
import dagre from '@dagrejs/dagre';
import { compareKeys } from '../../core/graph';

export const NODE_WIDTH = 180;
export const NODE_HEIGHT = 56;
const NODE_SEP = 32;
const RANK_SEP = 96;

export interface LayoutEdge {
  readonly key: string;
  readonly source: string;
  readonly destination: string;
}

/**
 * Top-left positions per node key. Inputs are sorted by key before insertion, so the result does
 * not depend on caller order. Cycles and self-loops are tolerated by dagre (it reverses back edges
 * internally). Coordinates are rounded to integers so output is stable text.
 */
export function computeLayout(
  nodeKeys: readonly string[],
  edges: readonly LayoutEdge[],
): Map<string, readonly [number, number]> {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'LR', nodesep: NODE_SEP, ranksep: RANK_SEP, ranker: 'network-simplex' });
  g.setDefaultEdgeLabel(() => ({}));
  for (const k of [...nodeKeys].sort(compareKeys)) {
    g.setNode(k, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const e of [...edges].sort((a, b) => compareKeys(a.key, b.key))) {
    g.setEdge(e.source, e.destination, {}, e.key);
  }
  dagre.layout(g);
  const out = new Map<string, readonly [number, number]>();
  for (const k of nodeKeys) {
    const n = g.node(k) as { x: number; y: number };
    out.set(k, [Math.round(n.x - NODE_WIDTH / 2), Math.round(n.y - NODE_HEIGHT / 2)]);
  }
  return out;
}
