/**
 * Independent reference for multi-source reachability (P4.3). A plain FIFO BFS over the raw
 * relationship list, with no sorting and no GraphIndex, so benchmark results can be checked
 * against a second implementation. Returns hop counts per reached entity (sources are 0).
 */
import type { Relationship } from '../../core/model/types';

export function referenceDepths(
  relationships: readonly Relationship[],
  sources: readonly string[],
  allowedTypes: readonly string[],
): Map<string, number> {
  const allowed = new Set(allowedTypes);
  const adjacency = new Map<string, string[]>();
  for (const r of relationships) {
    if (!allowed.has(r.type)) continue;
    const list = adjacency.get(r.source);
    if (list) list.push(r.destination);
    else adjacency.set(r.source, [r.destination]);
  }
  const depth = new Map<string, number>();
  const queue: string[] = [];
  for (const s of sources) {
    if (!depth.has(s)) {
      depth.set(s, 0);
      queue.push(s);
    }
  }
  for (const current of queue) {
    const d = depth.get(current) ?? 0;
    for (const next of adjacency.get(current) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, d + 1);
      queue.push(next);
    }
  }
  return depth;
}
