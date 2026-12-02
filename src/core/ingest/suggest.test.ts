import { describe, expect, it } from 'vitest';
import { validateEdgeMapping, validateEntityMapping, validateRelationshipMapping } from './mapping';
import {
  headerKey,
  suggestEdgeMapping,
  suggestEntityMapping,
  suggestRelationshipMapping,
} from './suggest';

describe('headerKey', () => {
  it('lowercases and collapses separators', () => {
    expect(headerKey('  Source_ID ')).toBe('source id');
    expect(headerKey('Destination-Id')).toBe('destination id');
  });
});

describe('suggestions', () => {
  it('matches exact names case-insensitively', () => {
    const h = ['ID', 'Type', 'NAME', 'Description', 'region'];
    expect(suggestEntityMapping(h)).toEqual({
      id: 0,
      type: 1,
      name: 2,
      description: 3,
      attributes: [],
    });
  });

  it('matches simple synonyms', () => {
    expect(suggestRelationshipMapping(['from', 'to', 'kind', 'edge_id'])).toEqual({
      source: 0,
      destination: 1,
      type: 2,
      id: 3,
      attributes: [],
    });
  });

  it('suggests nothing for unrelated headers', () => {
    expect(suggestEntityMapping(['x', 'y'])).toMatchObject({ id: null, type: null });
  });

  it('never suggests one column for two fields, so it cannot break the required-field rule', () => {
    const h = ['id', 'type'];
    const s = suggestRelationshipMapping(h);
    expect(
      validateRelationshipMapping(s, h).some((i) => i.code === 'column_shared_by_required_fields'),
    ).toBe(false);
    const entity = suggestEntityMapping(['id', 'type', 'name']);
    expect(validateEntityMapping(entity, ['id', 'type', 'name'])).toEqual([]);
  });

  it('handles the edge table with typed and named endpoints', () => {
    const h = [
      'source id',
      'source type',
      'source name',
      'destination id',
      'destination type',
      'destination name',
      'relationship type',
    ];
    const s = suggestEdgeMapping(h);
    expect(s).toMatchObject({
      source: 0,
      sourceType: 1,
      sourceName: 2,
      destination: 3,
      destinationType: 4,
      destinationName: 5,
      type: 6,
      id: null,
    });
    expect(validateEdgeMapping(s, h)).toEqual([]);
  });

  it('suggests the shipped sample headers', () => {
    expect(suggestEntityMapping(['id', 'type', 'name', 'description', 'data_label'])).toMatchObject(
      { id: 0, type: 1, name: 2, description: 3 },
    );
    expect(
      suggestRelationshipMapping([
        'source id',
        'destination id',
        'relationship type',
        'relationship id',
        'data_label',
      ]),
    ).toMatchObject({ source: 0, destination: 1, type: 2, id: 3 });
  });
});
