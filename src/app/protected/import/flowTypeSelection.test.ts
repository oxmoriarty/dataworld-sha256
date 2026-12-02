import { describe, expect, it } from 'vitest';
import type { ValidationOutput } from '../../../core/ingest';
import { relationshipTypesOf, selectedFlowTypes, toggleDeselected } from './flowTypeSelection';

const outputWith = (types: string[]) =>
  ({ relationships: types.map((type) => ({ type })) }) as unknown as ValidationOutput;

describe('flow type selection', () => {
  it('lists distinct types in first-seen order, and none without a preview', () => {
    expect(relationshipTypesOf(null)).toEqual([]);
    expect(relationshipTypesOf(outputWith(['b', 'a', 'b']))).toEqual(['b', 'a']);
  });

  it('selects everything by default and honours deselections', () => {
    expect(selectedFlowTypes(['a', 'b'], new Set())).toEqual(['a', 'b']);
    expect(selectedFlowTypes(['a', 'b'], new Set(['a']))).toEqual(['b']);
  });

  it('stays empty when all are deselected and ignores stale deselections', () => {
    expect(selectedFlowTypes(['a'], new Set(['a']))).toEqual([]);
    expect(selectedFlowTypes(['a'], new Set(['gone']))).toEqual(['a']);
    expect(selectedFlowTypes([], new Set())).toEqual([]);
  });

  it('toggles without mutating the input', () => {
    const start = new Set<string>();
    const off = toggleDeselected(start, 'a');
    expect([...off]).toEqual(['a']);
    expect(start.size).toBe(0);
    expect(toggleDeselected(off, 'a').size).toBe(0);
  });
});
