/**
 * Pure bookkeeping for manual node positions (design 5.9). The device keeps the last saved layout
 * (`baseRevision`, `baseOverrides`) and the nodes dragged since then (`localMoves`, absolute
 * top-left positions). Only moved nodes are ever stored. Every function returns a new state.
 */
import type { LayoutOverrides, LayoutPositions } from './types';

export interface LayoutTracking {
  readonly baseRevision: number;
  readonly baseOverrides: LayoutPositions;
  readonly localMoves: LayoutPositions;
  /** True when "Reset layout" ran and the reset has not been saved yet. */
  readonly resetPending: boolean;
}

export interface SavedLayout {
  readonly revision: number;
  readonly positions: LayoutPositions;
}

export const EMPTY_TRACKING: LayoutTracking = {
  baseRevision: 0,
  baseOverrides: {},
  localMoves: {},
  resetPending: false,
};

export function recordMove(
  state: LayoutTracking,
  key: string,
  position: readonly [number, number],
): LayoutTracking {
  return { ...state, localMoves: { ...state.localMoves, [key]: [position[0], position[1]] } };
}

/** Overrides to render: saved positions, then moves made since. */
export function effectiveOverrides(state: LayoutTracking): LayoutOverrides {
  return { positions: { ...state.baseOverrides, ...state.localMoves } };
}

export function hasOverrides(state: LayoutTracking): boolean {
  return Object.keys(state.baseOverrides).length + Object.keys(state.localMoves).length > 0;
}

/** Drops every override and moves, so the computed layout shows again. */
export function resetAll(state: LayoutTracking): LayoutTracking {
  return { ...state, baseOverrides: {}, localMoves: {}, resetPending: true };
}

/** Adopts a saved layout as the new base and clears the moves it contains. */
export function applySaved(state: LayoutTracking, saved: SavedLayout): LayoutTracking {
  return {
    ...state,
    baseRevision: saved.revision,
    baseOverrides: { ...saved.positions },
    localMoves: {},
    resetPending: false,
  };
}
