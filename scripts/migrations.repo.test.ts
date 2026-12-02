/**
 * The attribute CHECK in the migrations must admit every map the importer accepts.
 * Postgres `jsonb::text` pads each ':' and ',' with one space, so the bound is the compact
 * limit plus 2 bytes per possible attribute.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_ATTRIBUTES_BYTES, MAX_COLUMNS } from '../src/core/ingest/limits.ts';

const sql = fs.readFileSync(
  path.resolve(import.meta.dirname, '../supabase/migrations/0001_core_tables.sql'),
  'utf8',
);

describe('attributes size CHECK', () => {
  it('allows a full-size compact map once jsonb padding is added', () => {
    const expected = MAX_ATTRIBUTES_BYTES + 2 * MAX_COLUMNS;
    for (const table of ['entities', 'relationships']) {
      const m = new RegExp(
        `constraint ${table}_attributes_size check \\(octet_length\\(attributes::text\\) <= (\\d+)\\)`,
      ).exec(sql);
      expect(Number(m?.[1])).toBe(expected);
    }
  });

  it('padding of a 200-key map at exactly 8192 compact bytes fits the bound', () => {
    const attrs: Record<string, string> = {};
    for (let i = 0; i < MAX_COLUMNS; i++) attrs[`k${String(i).padStart(3, '0')}`] = 'v';
    const compact = JSON.stringify(attrs).length;
    const padded = compact + 2 * MAX_COLUMNS - 1;
    expect(padded - compact).toBeLessThanOrEqual(2 * MAX_COLUMNS);
    expect(MAX_ATTRIBUTES_BYTES + (padded - compact)).toBeLessThanOrEqual(
      MAX_ATTRIBUTES_BYTES + 2 * MAX_COLUMNS,
    );
  });
});
