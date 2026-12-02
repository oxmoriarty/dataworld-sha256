/** Pure helpers for the type filters (R-4.6). View-only: they never touch the world. */
import type { FlowViewState } from './types';

export interface TypeCount {
  readonly type: string;
  readonly label: string;
  /** Total entities or relationships of this type in the world, hidden or not. */
  readonly count: number;
}

export interface TypeCounts {
  readonly entityTypes: readonly TypeCount[];
  readonly relationshipTypes: readonly TypeCount[];
}

const tally = (items: readonly { type: string; typeLabel: string }[]): TypeCount[] => {
  const m = new Map<string, { label: string; count: number }>();
  for (const i of items) {
    const cur = m.get(i.type);
    if (cur) cur.count += 1;
    else m.set(i.type, { label: i.typeLabel, count: 1 });
  }
  return [...m.entries()]
    .map(([type, v]) => ({ type, label: v.label, count: v.count }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en') || (a.type < b.type ? -1 : 1));
};

/** Per-type totals, ordered by label then type id so the order is deterministic. */
export function countTypes(world: {
  readonly entities: readonly { type: string; typeLabel: string }[];
  readonly relationships: readonly { type: string; typeLabel: string }[];
}): TypeCounts {
  return {
    entityTypes: tally(world.entities),
    relationshipTypes: tally(world.relationships),
  };
}

const flip = (set: ReadonlySet<string>, type: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(type)) next.add(type);
  return next;
};

export function toggleEntityType(view: FlowViewState, type: string): FlowViewState {
  return { ...view, hiddenEntityTypes: flip(view.hiddenEntityTypes, type) };
}

export function toggleRelationshipType(view: FlowViewState, type: string): FlowViewState {
  return { ...view, hiddenRelationshipTypes: flip(view.hiddenRelationshipTypes, type) };
}

export const hasHiddenTypes = (view: FlowViewState): boolean =>
  view.hiddenEntityTypes.size > 0 || view.hiddenRelationshipTypes.size > 0;

/** Show all: clears both hidden sets and keeps the selection fields. */
export function resetFilters(view: FlowViewState): FlowViewState {
  return hasHiddenTypes(view)
    ? { ...view, hiddenEntityTypes: new Set(), hiddenRelationshipTypes: new Set() }
    : view;
}
