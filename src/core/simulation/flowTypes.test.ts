import { describe, expect, it } from 'vitest';
import { defaultFlowTypes, flowTypeMismatch } from './flowTypes';

describe('defaultFlowTypes', () => {
  it('keeps declared types that exist', () => {
    expect(defaultFlowTypes(['b', 'x'], ['a', 'b'])).toEqual(['b']);
  });
  it('returns nothing when none of the declared types exist, never broadening', () => {
    expect(defaultFlowTypes(['goods'], ['a', 'b'])).toEqual([]);
  });
  it('falls back to every relationship type when none are declared', () => {
    expect(defaultFlowTypes([], ['a', 'b'])).toEqual(['a', 'b']);
  });
  it('returns an empty list when there are no relationship types', () => {
    expect(defaultFlowTypes(['a'], [])).toEqual([]);
  });

  describe('flowTypeMismatch', () => {
    it('names unmatched declared types and relationship types not treated as flow', () => {
      expect(flowTypeMismatch(['b', 'x'], ['a', 'b'])).toEqual({
        unmatchedDeclared: ['x'],
        notFlow: ['a'],
      });
    });
    it('reports no gap when every type is declared or none are declared', () => {
      expect(flowTypeMismatch(['a', 'b'], ['a', 'b'])).toEqual({
        unmatchedDeclared: [],
        notFlow: [],
      });
      expect(flowTypeMismatch([], ['a', 'b'])).toEqual({ unmatchedDeclared: [], notFlow: [] });
    });
  });
});
