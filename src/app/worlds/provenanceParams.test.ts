import { describe, expect, it } from 'vitest';
import { parseProvenanceSearch, provenanceHref } from './provenanceParams';

describe('provenance links', () => {
  it('round-trips an entity key with reserved characters', () => {
    const href = provenanceHref('entity_state_change', 'f/1&x=#');
    expect(href.startsWith('/app/provenance?')).toBe(true);
    const search = href.slice(href.indexOf('?'));
    expect(parseProvenanceSearch(search)).toEqual({
      type: 'entity_state_change',
      entityKey: 'f/1&x=#',
    });
  });

  it('ignores an unknown type', () => {
    expect(parseProvenanceSearch('?new=wallet_sign')).toEqual({ type: null, entityKey: null });
    expect(parseProvenanceSearch('')).toEqual({ type: null, entityKey: null });
  });
});
