import { describe, expect, it } from 'vitest';
import {
  columnName,
  validateEdgeMapping,
  validateEntityMapping,
  validateRelationshipMapping,
  type EdgeMapping,
  type EntityMapping,
  type RelationshipMapping,
} from './mapping';

const entities: EntityMapping = { id: 0, type: 1, name: 2, description: null, attributes: [3] };
const relationships: RelationshipMapping = {
  source: 0,
  destination: 1,
  type: 2,
  id: null,
  attributes: [],
};
const edges: EdgeMapping = {
  source: 0,
  destination: 1,
  sourceType: null,
  destinationType: null,
  sourceName: null,
  destinationName: null,
  type: null,
  id: null,
  attributes: [],
};
const headers = ['a', 'b', 'c', 'd'];

describe('validateEntityMapping', () => {
  it('accepts a complete mapping', () => {
    expect(validateEntityMapping(entities, headers)).toEqual([]);
  });

  it('lists every unmapped required field', () => {
    const issues = validateEntityMapping({ ...entities, id: null, type: null }, headers);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe('missing_required_field');
    expect(issues[0]?.fields).toEqual(['id', 'type']);
    expect(issues[0]?.message).toContain('id, type');
  });

  it('does not require optional fields', () => {
    expect(validateEntityMapping({ ...entities, name: null, attributes: [] }, headers)).toEqual([]);
  });

  it('rejects one column mapped to two required fields', () => {
    const issues = validateEntityMapping({ ...entities, type: 0 }, headers);
    expect(issues.map((i) => i.code)).toEqual(['column_shared_by_required_fields']);
    expect(issues[0]?.fields).toEqual(['id', 'type']);
  });

  it('allows an optional field to share a column with a required field', () => {
    expect(validateEntityMapping({ ...entities, name: 0 }, headers)).toEqual([]);
  });

  it('reports columns that do not exist', () => {
    const issues = validateEntityMapping(
      { ...entities, name: 9, attributes: [1, -1, 2.5] },
      headers,
    );
    expect(issues.map((i) => i.code)).toEqual(['column_out_of_range']);
    expect(issues[0]?.fields).toEqual(['name', 'attributes']);
  });

  it('reports missing and shared together, in a fixed order', () => {
    const issues = validateEntityMapping({ ...entities, id: 1, type: 1, name: null }, headers);
    expect(issues.map((i) => i.code)).toEqual(['column_shared_by_required_fields']);
    const both = validateEntityMapping({ ...entities, id: null, type: null }, headers);
    expect(both.map((i) => i.code)).toEqual(['missing_required_field']);
  });
});

describe('validateRelationshipMapping', () => {
  it('accepts source and destination only', () => {
    expect(validateRelationshipMapping({ ...relationships, type: null }, headers)).toEqual([]);
  });

  it('lists missing source and destination', () => {
    const issues = validateRelationshipMapping(
      { ...relationships, source: null, destination: null },
      headers,
    );
    expect(issues[0]?.fields).toEqual(['source id', 'destination id']);
  });

  it('rejects the same column for source and destination', () => {
    const issues = validateRelationshipMapping({ ...relationships, destination: 0 }, headers);
    expect(issues[0]?.code).toBe('column_shared_by_required_fields');
    expect(issues[0]?.fields).toEqual(['source id', 'destination id']);
  });
});

describe('validateEdgeMapping', () => {
  it('accepts source and destination only', () => {
    expect(validateEdgeMapping(edges, headers)).toEqual([]);
  });

  it('lists missing required fields', () => {
    const issues = validateEdgeMapping({ ...edges, source: null }, headers);
    expect(issues[0]?.fields).toEqual(['source id']);
  });

  it('rejects the same column for source and destination', () => {
    expect(validateEdgeMapping({ ...edges, destination: 0 }, headers)[0]?.code).toBe(
      'column_shared_by_required_fields',
    );
  });

  it('names optional fields that point outside the file', () => {
    const issues = validateEdgeMapping({ ...edges, sourceType: 7, id: 8 }, headers);
    expect(issues[0]?.fields).toEqual(['source type', 'relationship id']);
  });
});

describe('columnName', () => {
  it('uses the header, or column_<n> when blank or absent', () => {
    expect(columnName(['x', ' ', 'z'], 0)).toBe('x');
    expect(columnName(['x', ' ', 'z'], 1)).toBe('column_2');
    expect(columnName(['x'], 4)).toBe('column_5');
  });
});
