/** Pure selection highlight set (R-4.4). No React, no DOM. */
import { neighbours, type GraphIndex } from '../../core/graph';

export interface Highlight {
  readonly selectedKey: string;
  /** The selected entity plus its distinct neighbours in either direction. */
  readonly nodeKeys: ReadonlySet<string>;
  /** Relationships incident to the selected entity (they connect it to its neighbours). */
  readonly edgeKeys: ReadonlySet<string>;
  /** Distinct neighbours other than the selected entity itself (a self-loop adds none). */
  readonly neighbourCount: number;
}

/** Returns null when nothing is selected or the key is not an entity of the index. */
export function computeHighlight(index: GraphIndex, key: string | null): Highlight | null {
  if (key === null || !index.entities.has(key)) return null;
  const nodeKeys = new Set<string>([key, ...neighbours(index, key, 'both')]);
  const edgeKeys = new Set<string>();
  for (const r of index.out.get(key) ?? []) edgeKeys.add(r.key);
  for (const r of index.in.get(key) ?? []) edgeKeys.add(r.key);
  return { selectedKey: key, nodeKeys, edgeKeys, neighbourCount: nodeKeys.size - 1 };
}
