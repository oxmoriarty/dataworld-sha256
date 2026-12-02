import { describe, expect, it } from 'vitest';
import { searchEntities, type SearchableEntity } from './search';

const e = (key: string, name: string, type = 'thing', typeLabel = 'Thing'): SearchableEntity => ({
  key,
  name,
  type,
  typeLabel,
});

const world = [
  e('sup-1', 'Acme Steel', 'supplier', 'Supplier'),
  e('fac-1', 'Steel Works', 'factory', 'Factory Plant'),
  e('fac-2', 'Beta Plant', 'factory', 'Factory Plant'),
  e('x-steel', 'Zed', 'warehouse', 'Warehouse'),
  e('steel', 'Other', 'warehouse', 'Warehouse'),
];

describe('searchEntities', () => {
  it('returns nothing for an empty or blank query', () => {
    expect(searchEntities(world, '')).toEqual({ results: [], total: 0 });
    expect(searchEntities(world, '   ').total).toBe(0);
  });

  it('matches case-insensitively on name, key, type and type label', () => {
    expect(searchEntities(world, 'ACME').results.map((r) => r.key)).toEqual(['sup-1']);
    expect(searchEntities(world, 'FAC-2').results.map((r) => r.key)).toEqual(['fac-2']);
    expect(searchEntities(world, 'SUPPLIER').results.map((r) => r.key)).toEqual(['sup-1']);
    expect(searchEntities(world, 'plant').results.map((r) => r.key)).toEqual(['fac-2', 'fac-1']);
  });

  it('reports no match', () => {
    expect(searchEntities(world, 'nothing here')).toEqual({ results: [], total: 0 });
  });

  it('orders exact, then prefix, then substring, then type, then name, then key', () => {
    expect(searchEntities(world, 'steel').results.map((r) => r.key)).toEqual([
      'steel',
      'fac-1',
      'sup-1',
      'x-steel',
    ]);
    expect(searchEntities(world, 'warehouse').results.map((r) => r.key)).toEqual([
      'steel',
      'x-steel',
    ]);
  });

  it('is deterministic regardless of input order', () => {
    const a = searchEntities(world, 'e').results;
    const b = searchEntities([...world].reverse(), 'e').results;
    expect(b).toEqual(a);
  });

  it('caps the list but reports the total', () => {
    const many = Array.from({ length: 120 }, (_, i) => e(`k${String(i)}`, `Item ${String(i)}`));
    const out = searchEntities(many, 'item');
    expect(out.total).toBe(120);
    expect(out.results).toHaveLength(50);
    expect(searchEntities(many, 'item', 5).results).toHaveLength(5);
  });
});
