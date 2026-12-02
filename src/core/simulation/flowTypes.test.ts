import { describe, expect, it } from 'vitest';
import { defaultFlowTypes } from './flowTypes';

describe('defaultFlowTypes', () => {
  it('keeps declared types that exist', () => {
    expect(defaultFlowTypes(['b', 'x'], ['a', 'b'])).toEqual(['b']);
  });
  it('falls back to every relationship type when none match', () => {
    expect(defaultFlowTypes(['goods'], ['a', 'b'])).toEqual(['a', 'b']);
  });
  it('falls back to every relationship type when none are declared', () => {
    expect(defaultFlowTypes([], ['a', 'b'])).toEqual(['a', 'b']);
  });
  it('returns an empty list when there are no relationship types', () => {
    expect(defaultFlowTypes(['a'], [])).toEqual([]);
  });
});
