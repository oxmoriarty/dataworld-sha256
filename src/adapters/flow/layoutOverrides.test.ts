import { describe, expect, it } from 'vitest';
import {
  EMPTY_TRACKING,
  applySaved,
  effectiveOverrides,
  hasOverrides,
  recordMove,
  resetAll,
} from './layoutOverrides';

describe('layout override bookkeeping', () => {
  it('stores only the nodes that were moved', () => {
    const s = recordMove(EMPTY_TRACKING, 'a', [10, 20]);
    expect(s.localMoves).toEqual({ a: [10, 20] });
    expect(effectiveOverrides(s).positions).toEqual({ a: [10, 20] });
    expect(hasOverrides(EMPTY_TRACKING)).toBe(false);
    expect(hasOverrides(s)).toBe(true);
  });

  it('lets moves override saved positions and keeps the last of repeated moves', () => {
    let s = applySaved(EMPTY_TRACKING, { revision: 2, positions: { a: [1, 1], b: [2, 2] } });
    s = recordMove(s, 'a', [5, 5]);
    s = recordMove(s, 'a', [6, 7]);
    expect(effectiveOverrides(s).positions).toEqual({ a: [6, 7], b: [2, 2] });
    expect(s.baseOverrides).toEqual({ a: [1, 1], b: [2, 2] });
  });

  it('reset clears saved positions and moves and marks the reset pending', () => {
    let s = applySaved(EMPTY_TRACKING, { revision: 2, positions: { a: [1, 1] } });
    s = resetAll(recordMove(s, 'b', [3, 3]));
    expect(effectiveOverrides(s).positions).toEqual({});
    expect(hasOverrides(s)).toBe(false);
    expect(s.resetPending).toBe(true);
    expect(s.baseRevision).toBe(2);
  });

  it('applying a saved layout sets the base, clears moves and the pending reset', () => {
    let s = resetAll(recordMove(EMPTY_TRACKING, 'a', [1, 1]));
    s = recordMove(s, 'c', [9, 9]);
    s = applySaved(s, { revision: 4, positions: { c: [9, 9] } });
    expect(s).toEqual({
      baseRevision: 4,
      baseOverrides: { c: [9, 9] },
      localMoves: {},
      resetPending: false,
    });
  });

  it('never mutates its inputs and is deterministic', () => {
    const saved = { revision: 1, positions: { a: [1, 1] as const } };
    const s0 = applySaved(EMPTY_TRACKING, saved);
    const frozen = JSON.stringify(s0);
    const pos: [number, number] = [4, 4];
    const s1 = recordMove(s0, 'b', pos);
    pos[0] = 99;
    expect(JSON.stringify(s0)).toBe(frozen);
    expect(s1.localMoves).toEqual({ b: [4, 4] });
    expect(recordMove(s0, 'b', [4, 4])).toEqual(s1);
    resetAll(s1);
    expect(s1.localMoves).toEqual({ b: [4, 4] });
    expect(saved.positions).toEqual({ a: [1, 1] });
  });
});
