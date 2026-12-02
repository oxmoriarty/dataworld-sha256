import { describe, expect, it } from 'vitest';
import { entityKeyFromSearch, explorerEntityHref } from './entityParam';

const valid = new Set(['a', 'b/1', 'c d&e', 'ü']);

describe('entityKeyFromSearch', () => {
  it('returns a key that is in the world', () => {
    expect(entityKeyFromSearch('?entity=a', valid)).toBe('a');
  });

  it('ignores unknown keys, missing parameters and empty values', () => {
    expect(entityKeyFromSearch('?entity=nope', valid)).toBeNull();
    expect(entityKeyFromSearch('', valid)).toBeNull();
    expect(entityKeyFromSearch('?other=a', valid)).toBeNull();
    expect(entityKeyFromSearch('?entity=', valid)).toBeNull();
  });

  it('uses the first valid value when several are given', () => {
    expect(entityKeyFromSearch('?entity=nope&entity=b%2F1&entity=a', valid)).toBe('b/1');
  });

  it('decodes encoded keys, and round-trips what explorerEntityHref writes', () => {
    for (const key of valid) {
      const href = explorerEntityHref(key);
      expect(href.startsWith('/app/explorer?entity=')).toBe(true);
      expect(entityKeyFromSearch(href.slice(href.indexOf('?')), valid)).toBe(key);
    }
  });
});
