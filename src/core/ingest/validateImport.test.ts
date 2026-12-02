import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph';
import type { World } from '../model';
import { issuesToText, type Issue, type IssueCode } from './importIssues';
import type { EdgeMapping, EntityMapping, ImportTable, RelationshipMapping } from './mapping';
import { MAX_ATTRIBUTES_BYTES, MAX_CELL_CHARS, MAX_KEY_CHARS } from './limits';
import { assignRelationshipKeys } from './normalize';
import {
  validateModeA,
  validateModeB,
  type ValidateOptions,
  type ValidationOutput,
} from './validateImport';

const SKIP: ValidateOptions = { skipInvalid: true };
const BLOCK: ValidateOptions = { skipInvalid: false };

/** Rows are numbered from 2 (a header row is row 1) unless `first` is given. */
function table(headers: string[], rows: string[][], first = 2): ImportTable {
  return { headers, rows: rows.map((cells, i) => ({ row: first + i, cells })) };
}

const E_HEADERS = ['id', 'type', 'name', 'description', 'region'];
const E_MAP: EntityMapping = { id: 0, type: 1, name: 2, description: 3, attributes: [4] };
const R_HEADERS = ['source id', 'destination id', 'relationship type', 'relationship id', 'note'];
const R_MAP: RelationshipMapping = {
  source: 0,
  destination: 1,
  type: 2,
  id: 3,
  attributes: [4],
};
const B_HEADERS = [
  'from',
  'to',
  'from type',
  'to type',
  'from name',
  'to name',
  'kind',
  'edge id',
  'note',
];
const B_MAP: EdgeMapping = {
  source: 0,
  destination: 1,
  sourceType: 2,
  destinationType: 3,
  sourceName: 4,
  destinationName: 5,
  type: 6,
  id: 7,
  attributes: [8],
};

const ent = (...rows: string[][]): ImportTable => table(E_HEADERS, rows);
const rel = (...rows: string[][]): ImportTable => table(R_HEADERS, rows);
const edge = (...rows: string[][]): ImportTable => table(B_HEADERS, rows);
const A = (e: ImportTable, r: ImportTable, o = SKIP): ValidationOutput =>
  validateModeA({ table: e, mapping: E_MAP }, { table: r, mapping: R_MAP }, o);
const B = (t: ImportTable, o = SKIP): ValidationOutput =>
  validateModeB({ table: t, mapping: B_MAP }, o);

const E1 = ['e1', 'Supplier', 'One', 'd', 'north'];
const E2 = ['e2', 'Factory', 'Two', '', 'south'];

function find(out: ValidationOutput, code: IssueCode): Issue[] {
  return out.issues.filter((i) => i.code === code);
}

function expectIssue(
  out: ValidationOutput,
  code: IssueCode,
  expected: { row: number; column: string; severity: 'error' | 'warning'; table: string },
): void {
  const found = find(out, code);
  expect(found, `issue ${code}`).toHaveLength(1);
  expect(found[0]).toMatchObject(expected);
}

describe('Mode A valid input', () => {
  it('accepts clean data with no issues', () => {
    const out = A(ent(E1, E2), rel(['e1', 'e2', 'Supplies', 'r1', 'x']));
    expect(out.issues).toEqual([]);
    expect(out.blocking).toBe(false);
    expect(out.summary).toBe('No rows were skipped.');
    expect(out.counts).toEqual({
      entities: 2,
      relationships: 1,
      errors: 0,
      warnings: 0,
      skippedEntityRows: 0,
      skippedRelationshipRows: 0,
      skippedRows: 0,
      mergedRows: 0,
    });
    expect(out.entities[0]).toMatchObject({
      key: 'e1',
      type: 'supplier',
      typeLabel: 'Supplier',
      name: 'One',
      description: 'd',
    });
    expect(out.entities[0]?.attributes).toEqual({ region: 'north' });
    expect(out.entities[1]?.description).toBeUndefined();
    expect(out.relationships[0]).toMatchObject({
      key: 'r1',
      type: 'supplies',
      typeLabel: 'Supplies',
      source: 'e1',
      destination: 'e2',
    });
  });

  it('falls back to the id when the name is blank or unmapped', () => {
    const out = A(ent(['e1', 'T', '', '', '']), rel());
    expect(out.entities[0]?.name).toBe('e1');
    const unmapped = validateModeA(
      { table: ent(['e1', 'T', 'N', '', '']), mapping: { ...E_MAP, name: null } },
      { table: rel(), mapping: R_MAP },
      SKIP,
    );
    expect(unmapped.entities[0]?.name).toBe('e1');
  });

  it('generates relationship keys when no id is supplied or the column is unmapped', () => {
    const out = A(ent(E1, E2), rel(['e1', 'e2', 'Supplies', '', '']));
    expect(out.relationships[0]?.key).toBe('rel:e1|supplies|e2|1');
    const unmapped = validateModeA(
      { table: ent(E1, E2), mapping: E_MAP },
      {
        table: rel(['e1', 'e2', 'Supplies', 'r9', '']),
        mapping: { ...R_MAP, id: null, type: null },
      },
      SKIP,
    );
    expect(unmapped.relationships[0]).toMatchObject({
      key: 'rel:e1|unknown|e2|1',
      type: 'unknown',
    });
    expect(find(unmapped, 'blank_type_defaulted')).toEqual([]);
  });
});

describe('Mode A errors', () => {
  it('empty_id', () => {
    const out = A(ent(['  ', 'T', 'N', '', ''], E1), rel());
    expectIssue(out, 'empty_id', { row: 2, column: 'id', severity: 'error', table: 'entities' });
    expect(out.entities.map((e) => e.key)).toEqual(['e1']);
  });

  it('duplicate_entity_conflict (type, name, description or attribute differ)', () => {
    for (const changed of [
      ['e1', 'Other', 'One', 'd', 'north'],
      ['e1', 'Supplier', 'Changed', 'd', 'north'],
      ['e1', 'Supplier', 'One', 'changed', 'north'],
      ['e1', 'Supplier', 'One', 'd', 'east'],
    ]) {
      const out = A(ent(E1, changed), rel());
      expectIssue(out, 'duplicate_entity_conflict', {
        row: 3,
        column: 'id',
        severity: 'error',
        table: 'entities',
      });
      expect(out.entities).toHaveLength(1);
      expect(out.entities[0]?.name).toBe('One');
    }
  });

  it('unknown_entity for source and destination, with the column name', () => {
    const out = A(ent(E1), rel(['e1', 'zz', 'T', '', ''], ['zz', 'e1', 'T', '', '']));
    const found = find(out, 'unknown_entity');
    expect(found.map((i) => [i.row, i.column, i.severity, i.table])).toEqual([
      [2, 'destination id', 'error', 'relationships'],
      [3, 'source id', 'error', 'relationships'],
    ]);
    expect(out.relationships).toEqual([]);
  });

  it('unknown_entity is case-sensitive', () => {
    const out = A(ent(E1), rel(['E1', 'e1', 'T', '', '']));
    expectIssue(out, 'unknown_entity', {
      row: 2,
      column: 'source id',
      severity: 'error',
      table: 'relationships',
    });
  });

  it('empty_source and empty_destination', () => {
    const out = A(ent(E1), rel(['', 'e1', 'T', '', ''], ['e1', ' ', 'T', '', '']));
    expectIssue(out, 'empty_source', {
      row: 2,
      column: 'source id',
      severity: 'error',
      table: 'relationships',
    });
    expectIssue(out, 'empty_destination', {
      row: 3,
      column: 'destination id',
      severity: 'error',
      table: 'relationships',
    });
    expect(find(out, 'unknown_entity')).toEqual([]);
  });

  it('column_count_mismatch for short and long rows in both tables', () => {
    const out = A(
      ent(E1, ['e2', 'T'], [...E2, 'extra']),
      rel(['e1'], ['e1', 'e1', 'T', '', '', 'x']),
    );
    expect(find(out, 'column_count_mismatch').map((i) => [i.table, i.row, i.column])).toEqual([
      ['entities', 3, ''],
      ['entities', 4, ''],
      ['relationships', 2, ''],
      ['relationships', 3, ''],
    ]);
    expect(out.counts.skippedEntityRows).toBe(2);
    expect(out.counts.skippedRelationshipRows).toBe(2);
  });

  it('duplicate_relationship_conflict for the same id with different content', () => {
    const out = A(ent(E1, E2), rel(['e1', 'e2', 'T', 'r1', ''], ['e2', 'e1', 'T', 'r1', '']));
    expectIssue(out, 'duplicate_relationship_conflict', {
      row: 3,
      column: 'relationship id',
      severity: 'error',
      table: 'relationships',
    });
    expect(out.relationships).toHaveLength(1);
  });

  it('duplicate_relationship_conflict when a supplied id equals a generated key', () => {
    const out = A(
      ent(E1, E2),
      rel(['e1', 'e2', 'T', '', ''], ['e1', 'e2', 'T', 'rel:e1|t|e2|1', '']),
    );
    expectIssue(out, 'duplicate_relationship_conflict', {
      row: 3,
      column: 'relationship id',
      severity: 'error',
      table: 'relationships',
    });
  });

  it('key_too_long for entity id, type slug, supplied relationship id and generated key', () => {
    const long = 'x'.repeat(MAX_KEY_CHARS + 1);
    const out = A(
      ent([long, 'T', '', '', ''], ['e1', long, '', '', ''], E2),
      rel(['e2', 'e2', 'T', long, '']),
    );
    const found = find(out, 'key_too_long');
    expect(found.map((i) => [i.table, i.row, i.column])).toEqual([
      ['entities', 2, 'id'],
      ['entities', 3, 'type'],
      ['relationships', 2, 'relationship id'],
    ]);
  });

  it('key_too_long for the generated key even when every part is within the limit', () => {
    const a = 'a'.repeat(100);
    const b = 'b'.repeat(95);
    const out = validateModeA(
      {
        table: table(
          ['id', 'type'],
          [
            [a, 'T'],
            [b, 'T'],
          ],
        ),
        mapping: { ...E_MAP, name: null, description: null, attributes: [] },
      },
      {
        table: table(['s', 'd'], [[a, b]]),
        mapping: { source: 0, destination: 1, type: null, id: null, attributes: [] },
      },
      SKIP,
    );
    expectIssue(out, 'key_too_long', {
      row: 2,
      column: 's',
      severity: 'error',
      table: 'relationships',
    });
    expect(out.relationships).toEqual([]);
  });

  it('key_too_long when the lower-cased type slug is over the limit', () => {
    const out = A(ent(['e1', 'İ'.repeat(120), '', '', '']), rel());
    expectIssue(out, 'key_too_long', {
      row: 2,
      column: 'type',
      severity: 'error',
      table: 'entities',
    });
  });

  it('accepts a 200 character name and reports name_too_long for 201 in Mode A', () => {
    const ok = A(ent(['e1', 'T', 'n'.repeat(MAX_KEY_CHARS), '', '']), rel(), BLOCK);
    expect(find(ok, 'name_too_long')).toEqual([]);
    expect(ok.blocking).toBe(false);

    const rows = [E1, ['e3', 'T', 'n'.repeat(MAX_KEY_CHARS + 1), '', ''], E2];
    const blocked = A(ent(...rows), rel(), BLOCK);
    expectIssue(blocked, 'name_too_long', {
      row: 3,
      column: 'name',
      severity: 'error',
      table: 'entities',
    });
    expect(blocked.blocking).toBe(true);
    const message = find(blocked, 'name_too_long')[0]?.message ?? '';
    expect(message).toContain(String(MAX_KEY_CHARS));
    expect(message).not.toContain('nnnn');

    const skipped = A(ent(...rows), rel());
    expect(skipped.blocking).toBe(false);
    expect(skipped.entities.map((e) => e.key)).toEqual(['e1', 'e2']);
    expect(skipped.counts).toMatchObject({
      entities: 2,
      errors: 1,
      skippedEntityRows: 1,
      skippedRelationshipRows: 0,
      skippedRows: 1,
    });
  });

  it('reports name_too_long for source and destination names in Mode B', () => {
    const edges = [
      ['a', 'b', 'T', 'T', 'n'.repeat(MAX_KEY_CHARS), 'm'.repeat(MAX_KEY_CHARS), 'k', 'r1', ''],
      ['c', 'd', 'T', 'T', 'n'.repeat(MAX_KEY_CHARS + 1), 'ok', 'k', 'r2', ''],
      ['e', 'f', 'T', 'T', 'ok', 'm'.repeat(MAX_KEY_CHARS + 1), 'k', 'r3', ''],
    ];
    const blocked = B(edge(...edges), BLOCK);
    expect(blocked.blocking).toBe(true);
    expect(
      find(blocked, 'name_too_long').map((i) => [i.table, i.row, i.column, i.severity]),
    ).toEqual([
      ['edges', 3, 'from name', 'error'],
      ['edges', 4, 'to name', 'error'],
    ]);

    const skipped = B(edge(...edges));
    expect(skipped.blocking).toBe(false);
    expect(skipped.relationships.map((r) => r.key)).toEqual(['r1']);
    expect(skipped.entities.map((e) => e.key)).toEqual(['a', 'b']);
    expect(skipped.counts).toMatchObject({
      entities: 2,
      relationships: 1,
      errors: 2,
      skippedRelationshipRows: 2,
      skippedRows: 2,
    });
  });

  it('attributes_too_large at the 8192 byte boundary', () => {
    // Values are cut at 1000 characters, so spread the size over many columns.
    const cols = Array.from({ length: 10 }, (_, i) => `c${String(i)}`);
    const make = (extra: number): ValidationOutput => {
      const base = new TextEncoder().encode(`{${cols.map((c) => `"${c}":""`).join(',')}}`).length;
      let budget = MAX_ATTRIBUTES_BYTES - base + extra;
      const values = cols.map(() => {
        const n = Math.min(MAX_CELL_CHARS, budget);
        budget -= n;
        return 'v'.repeat(n);
      });
      expect(budget).toBe(0);
      return validateModeA(
        {
          table: table(['id', 'type', ...cols], [['e1', 'T', ...values]]),
          mapping: {
            id: 0,
            type: 1,
            name: null,
            description: null,
            attributes: cols.map((_, i) => i + 2),
          },
        },
        { table: rel(), mapping: R_MAP },
        SKIP,
      );
    };
    expect(find(make(0), 'attributes_too_large')).toEqual([]);
    expect(make(0).entities).toHaveLength(1);
    const over = make(1);
    expectIssue(over, 'attributes_too_large', {
      row: 2,
      column: '',
      severity: 'error',
      table: 'entities',
    });
    expect(over.entities).toEqual([]);
  });
});

describe('Mode A warnings', () => {
  it('self_loop', () => {
    const out = A(ent(E1), rel(['e1', 'e1', 'T', '', '']));
    expectIssue(out, 'self_loop', {
      row: 2,
      column: 'source id',
      severity: 'warning',
      table: 'relationships',
    });
    expect(out.relationships).toHaveLength(1);
  });

  it('duplicate_relationship keeps both with keys |1 and |2', () => {
    const out = A(
      ent(E1, E2),
      rel(['e1', 'e2', 'Supplies', '', 'a'], ['e1', 'e2', 'supplies', '', 'b']),
    );
    expectIssue(out, 'duplicate_relationship', {
      row: 3,
      column: 'source id',
      severity: 'warning',
      table: 'relationships',
    });
    expect(out.relationships.map((r) => r.key)).toEqual([
      'rel:e1|supplies|e2|1',
      'rel:e1|supplies|e2|2',
    ]);
    expect(out.relationships.map((r) => r.key)).toEqual(
      assignRelationshipKeys([
        { source: 'e1', type: 'supplies', destination: 'e2' },
        { source: 'e1', type: 'supplies', destination: 'e2' },
      ]),
    );
  });

  it('generated keys are numbered over accepted rows only', () => {
    const out = A(
      ent(E1, E2),
      rel(['e1', 'e2', 'T', '', 'a'], ['e1', 'zz', 'T', '', 'a'], ['e1', 'e2', 'T', '', 'b']),
    );
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:e1|t|e2|1', 'rel:e1|t|e2|2']);
  });

  it('unused_entity', () => {
    const out = A(ent(E1, E2), rel(['e1', 'e1', 'T', '', '']));
    expectIssue(out, 'unused_entity', {
      row: 3,
      column: 'id',
      severity: 'warning',
      table: 'entities',
    });
  });

  it('blank_type_defaulted for entities and relationships', () => {
    const out = A(ent(['e1', ' ', '', '', ''], E2), rel(['e1', 'e2', '', '', '']));
    expect(find(out, 'blank_type_defaulted').map((i) => [i.table, i.row, i.column])).toEqual([
      ['entities', 2, 'type'],
      ['relationships', 2, 'relationship type'],
    ]);
    expect(out.entities[0]).toMatchObject({ type: 'unknown', typeLabel: 'unknown' });
    expect(out.relationships[0]?.type).toBe('unknown');
  });

  it('value_truncated at the 1000 / 1001 character boundary, for name, description and attributes', () => {
    const ok = 'n'.repeat(MAX_CELL_CHARS);
    const over = 'n'.repeat(MAX_CELL_CHARS + 1);
    expect(find(A(ent(['e1', 'T', ok, ok, ok]), rel()), 'value_truncated')).toEqual([]);
    const out = A(ent(['e1', 'T', over, over, over]), rel(['e1', 'e1', 'T', '', over]));
    expect(find(out, 'value_truncated').map((i) => [i.table, i.row, i.column])).toEqual([
      ['entities', 2, 'description'],
      ['entities', 2, 'name'],
      ['entities', 2, 'region'],
      ['relationships', 2, 'note'],
    ]);
    // A truncated name is still over the model's name limit, so the entity row is skipped.
    expect(find(out, 'name_too_long').map((i) => [i.table, i.row, i.column])).toEqual([
      ['entities', 2, 'name'],
    ]);
    expect(out.entities).toEqual([]);
    expect(out.counts.skippedEntityRows).toBe(1);
  });

  it('id_case_or_whitespace_variant', () => {
    const out = A(
      ent(['Ab c', 'T', '', '', ''], ['ab C', 'T', '', '', ''], ['abc', 'T', '', '', '']),
      rel(),
    );
    expect(find(out, 'id_case_or_whitespace_variant').map((i) => [i.row, i.column])).toEqual([
      [3, 'id'],
      [4, 'id'],
    ]);
    expect(out.entities).toHaveLength(3);
  });

  it('identical_duplicate_merged for entities and relationships with the same supplied id', () => {
    const out = A(
      ent(E1, [' e1 ', 'Supplier', 'One', 'd', 'north'], E2),
      rel(['e1', 'e2', 'T', 'r1', 'x'], ['e1', 'e2', 'T', 'r1', 'x']),
    );
    expect(
      find(out, 'identical_duplicate_merged').map((i) => [i.table, i.row, i.column, i.severity]),
    ).toEqual([
      ['entities', 3, 'id', 'warning'],
      ['relationships', 3, 'relationship id', 'warning'],
    ]);
    expect(out.entities).toHaveLength(2);
    expect(out.relationships).toHaveLength(1);
    expect(find(out, 'duplicate_relationship')).toEqual([]);
    expect(out.counts).toMatchObject({ mergedRows: 2, skippedRows: 0, errors: 0, warnings: 2 });
  });

  it('attribute_column_collision and empty_attribute_column are reported, not dropped silently', () => {
    const out = validateModeA(
      {
        table: table(['id', 'type', 'a', ' a', ' '], [['e1', 'T', '1', '2', '3']]),
        mapping: { id: 0, type: 1, name: null, description: null, attributes: [2, 3, 4] },
      },
      { table: rel(), mapping: R_MAP },
      SKIP,
    );
    expectIssue(out, 'attribute_column_collision', {
      row: 2,
      column: ' a',
      severity: 'warning',
      table: 'entities',
    });
    expectIssue(out, 'empty_attribute_column', {
      row: 2,
      column: 'column_5',
      severity: 'warning',
      table: 'entities',
    });
    expect(out.entities[0]?.attributes).toEqual({ a: '2', '': '3' });
  });

  it('prototype-like headers cannot alter prototypes', () => {
    const out = validateModeA(
      {
        table: table(['id', 'type', '__proto__', 'constructor'], [['e1', 'T', 'x', 'y']]),
        mapping: { id: 0, type: 1, name: null, description: null, attributes: [2, 3] },
      },
      { table: rel(), mapping: R_MAP },
      SKIP,
    );
    expect(Object.getPrototypeOf(out.entities[0]?.attributes)).toBeNull();
    expect(Object.hasOwn(Object.prototype, 'x')).toBe(false);
    expect(out.entities[0]?.attributes).toHaveProperty(['__proto__'], 'x');
  });
});

describe('boundaries', () => {
  it('accepts a 200 character key and rejects 201', () => {
    const k200 = 'k'.repeat(MAX_KEY_CHARS);
    const k201 = 'k'.repeat(MAX_KEY_CHARS + 1);
    expect(find(A(ent([k200, 'T', '', '', '']), rel()), 'key_too_long')).toEqual([]);
    expect(find(A(ent([k201, 'T', '', '', '']), rel()), 'key_too_long')).toHaveLength(1);
    expect(find(B(edge([k200, 'b', '', '', '', '', 't', 'r', ''])), 'key_too_long')).toEqual([]);
    expect(find(B(edge([k201, 'b', '', '', '', '', 't', 'r', ''])), 'key_too_long')).toHaveLength(
      1,
    );
  });

  it('empty tables give an empty, non-blocking result', () => {
    const out = A(ent(), rel());
    expect(out).toMatchObject({ blocking: false, issues: [], entities: [], relationships: [] });
    expect(B(edge()).issues).toEqual([]);
  });

  it('a table with no headers and no rows does not throw', () => {
    expect(() =>
      validateModeB(
        { table: { headers: [], rows: [] }, mapping: { ...B_MAP, source: 0, destination: 1 } },
        SKIP,
      ),
    ).not.toThrow();
  });
});

describe('mapping problems', () => {
  it('block the import with row 0 issues and never throw', () => {
    const out = validateModeA(
      { table: ent(E1), mapping: { ...E_MAP, id: null } },
      { table: rel(), mapping: { ...R_MAP, destination: 0 } },
      SKIP,
    );
    expect(out.blocking).toBe(true);
    expect(out.issues.map((i) => [i.table, i.row, i.code, i.column])).toEqual([
      ['entities', 0, 'missing_required_field', 'id'],
      ['relationships', 0, 'column_shared_by_required_fields', 'source id, destination id'],
    ]);
    expect(out.entities).toEqual([]);
    const b = validateModeB({ table: edge(), mapping: { ...B_MAP, destination: null } }, SKIP);
    expect(b.blocking).toBe(true);
    expect(b.issues[0]).toMatchObject({ code: 'missing_required_field', table: 'edges', row: 0 });
  });
});

describe('multiple simultaneous errors and ordering', () => {
  const entities = ent(['', 'T', '', '', ''], E1, ['e1', 'Other', '', '', ''], ['e3'], E2);
  const rels = rel(['e1', 'zz', 'T', '', ''], ['', 'e2', 'T', '', ''], ['e1', 'e1']);

  it('reports every error with its row and column in a fixed order', () => {
    const out = A(entities, rels, BLOCK);
    expect(out.issues.map((i) => [i.table, i.row, i.column, i.code])).toEqual([
      ['entities', 2, 'id', 'empty_id'],
      ['entities', 3, 'id', 'unused_entity'],
      ['entities', 4, 'id', 'duplicate_entity_conflict'],
      ['entities', 5, '', 'column_count_mismatch'],
      ['entities', 6, 'id', 'unused_entity'],
      ['relationships', 2, 'destination id', 'unknown_entity'],
      ['relationships', 3, 'source id', 'empty_source'],
      ['relationships', 4, '', 'column_count_mismatch'],
    ]);
    expect(out.issues.filter((i) => i.severity === 'error')).toHaveLength(6);
  });

  it('blocks everything without skipInvalid and builds nothing', () => {
    const out = A(entities, rels, BLOCK);
    expect(out.blocking).toBe(true);
    expect(out.entities).toEqual([]);
    expect(out.relationships).toEqual([]);
    expect(out.counts).toMatchObject({
      entities: 0,
      relationships: 0,
      errors: 6,
      warnings: 2,
      skippedRows: 0,
    });
    expect(out.summary).toBe(
      'Import is blocked by 6 errors. Nothing was imported. Choose to skip invalid rows to import the valid rows.',
    );
  });

  it('skips exactly the rows with errors and states the number', () => {
    const out = A(entities, rels, SKIP);
    expect(out.blocking).toBe(false);
    expect(out.entities.map((e) => e.key)).toEqual(['e1', 'e2']);
    expect(out.relationships).toEqual([]);
    expect(out.counts).toEqual({
      entities: 2,
      relationships: 0,
      errors: 6,
      warnings: 2,
      skippedEntityRows: 3,
      skippedRelationshipRows: 3,
      skippedRows: 6,
      mergedRows: 0,
    });
    expect(out.summary).toBe('Skipped 6 rows: 3 entity rows and 3 relationship rows with errors.');
  });

  it('skips a relationship that points at a skipped entity (cascade)', () => {
    const out = A(
      ent(['e1', 'T', '', '', ''], ['', 'T', '', '', ''], ['e3', 'T', 'x', '', '', 'extra']),
      rel(['e1', 'e3', 'T', '', '']),
    );
    expectIssue(out, 'unknown_entity', {
      row: 2,
      column: 'destination id',
      severity: 'error',
      table: 'relationships',
    });
    expect(out.counts).toMatchObject({
      skippedEntityRows: 2,
      skippedRelationshipRows: 1,
      skippedRows: 3,
    });
    expect(out.summary).toBe('Skipped 3 rows: 2 entity rows and 1 relationship row with errors.');
    expect(out.relationships).toEqual([]);
  });

  it('uses singular wording for one error', () => {
    const out = A(ent(['', 'T', '', '', '']), rel(), BLOCK);
    expect(out.summary).toContain('blocked by 1 error.');
  });

  it('is deterministic across repeated runs and does not mutate its input', () => {
    const e = entities;
    const r = rels;
    const snapshot = JSON.stringify([e, r]);
    const first = A(e, r, SKIP);
    const second = A(e, r, SKIP);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(JSON.stringify([e, r])).toBe(snapshot);
  });

  it('numbers rows without a header row from 1', () => {
    const out = A(table(E_HEADERS, [['', 'T', '', '', '']], 1), rel());
    expect(find(out, 'empty_id')[0]?.row).toBe(1);
  });

  it('issue messages are fixed text that never echo cell values', () => {
    const secret = 'SECRET-VALUE-123';
    const out = A(
      ent([secret, 'T', '', '', ''], [secret, 'Other', '', '', '']),
      rel([secret, 'nope-' + secret, secret, secret, secret]),
    );
    for (const i of out.issues) expect(i.message).not.toContain(secret);
    expect(issuesToText(out.issues)).not.toContain(secret);
  });
});

describe('issuesToText', () => {
  it('exports one sorted line per issue', () => {
    const out = A(ent(['', 'T', '', '', ''], E1), rel(['e1', 'e1', 'T', '', '']), BLOCK);
    const text = issuesToText([...out.issues].reverse());
    expect(text.split('\n')).toEqual([
      'error [empty_id] entities row 2 column "id": The id is empty.',
      'warning [self_loop] relationships row 2 column "source id": The relationship starts and ends at the same entity.',
    ]);
    expect(issuesToText([])).toBe('');
  });

  it('keeps column names with line breaks on one line', () => {
    const text = issuesToText([
      {
        severity: 'error',
        code: 'empty_id',
        table: 'entities',
        row: 2,
        column: 'a\nb',
        message: 'm',
      },
    ]);
    expect(text.split('\n')).toHaveLength(1);
  });
});

describe('Mode B', () => {
  const row = (
    from: string,
    to: string,
    extra: Partial<Record<'ft' | 'tt' | 'fn' | 'tn' | 'kind' | 'id' | 'note', string>> = {},
  ): string[] => [
    from,
    to,
    extra.ft ?? '',
    extra.tt ?? '',
    extra.fn ?? '',
    extra.tn ?? '',
    extra.kind ?? 'ships',
    extra.id ?? '',
    extra.note ?? '',
  ];

  it('derives entities and relationships from a clean file', () => {
    const out = B(
      edge(
        row('a', 'b', { ft: 'Supplier', tt: 'Factory', fn: 'A', tn: 'B', id: 'r1', note: 'n' }),
        row('b', 'c', { tt: 'Store' }),
      ),
    );
    expect(out.issues.filter((i) => i.code !== 'blank_type_defaulted')).toEqual([]);
    expect(out.entities.map((e) => [e.key, e.type, e.name])).toEqual([
      ['a', 'supplier', 'A'],
      ['b', 'factory', 'B'],
      ['c', 'store', 'c'],
    ]);
    expect(out.relationships.map((r) => [r.key, r.type, r.source, r.destination])).toEqual([
      ['r1', 'ships', 'a', 'b'],
      ['rel:b|ships|c|1', 'ships', 'b', 'c'],
    ]);
    expect(out.relationships[0]?.attributes).toEqual({ note: 'n' });
  });

  it('empty_source and empty_destination', () => {
    const out = B(edge(row('', 'b'), row('a', ' ')));
    expectIssue(out, 'empty_source', { row: 2, column: 'from', severity: 'error', table: 'edges' });
    expectIssue(out, 'empty_destination', {
      row: 3,
      column: 'to',
      severity: 'error',
      table: 'edges',
    });
    expect(out.counts.skippedRelationshipRows).toBe(2);
    expect(out.entities).toEqual([]);
  });

  it('column_count_mismatch', () => {
    const out = B(edge(['a', 'b'], [...row('a', 'b'), 'x']));
    expect(find(out, 'column_count_mismatch').map((i) => [i.row, i.column])).toEqual([
      [2, ''],
      [3, ''],
    ]);
  });

  it('blank fills from non-blank without conflict', () => {
    const out = B(
      edge(
        row('a', 'b'),
        row('a', 'c', { ft: 'Supplier', fn: 'Alpha' }),
        row('d', 'a', { tt: 'supplier', tn: 'Alpha' }),
      ),
    );
    expect(find(out, 'duplicate_entity_conflict')).toEqual([]);
    expect(out.entities.find((e) => e.key === 'a')).toMatchObject({
      type: 'supplier',
      name: 'Alpha',
    });
  });

  it('duplicate_entity_conflict for conflicting type or name', () => {
    const type = B(edge(row('a', 'b', { ft: 'Supplier' }), row('a', 'c', { ft: 'Factory' })));
    expectIssue(type, 'duplicate_entity_conflict', {
      row: 3,
      column: 'from type',
      severity: 'error',
      table: 'edges',
    });
    const name = B(edge(row('x', 'a', { tn: 'One' }), row('y', 'a', { tn: 'Two' })));
    expectIssue(name, 'duplicate_entity_conflict', {
      row: 3,
      column: 'to name',
      severity: 'error',
      table: 'edges',
    });
    expect(name.entities.map((e) => e.key)).toEqual(['x', 'a']);
    expect(name.entities.find((e) => e.key === 'a')?.name).toBe('One');
    expect(name.counts.skippedRelationshipRows).toBe(1);
  });

  it('types differing only by case are the same type', () => {
    const out = B(edge(row('a', 'b', { ft: 'Supplier' }), row('a', 'c', { ft: 'SUPPLIER' })));
    expect(find(out, 'duplicate_entity_conflict')).toEqual([]);
    expect(out.entities[0]?.typeLabel).toBe('Supplier');
  });

  it('a rejected row does not register its entities', () => {
    const out = B(
      edge(row('p', 'q', { ft: 'T', tt: 'T' }), row('a', 'p', { ft: 'T', tt: 'Other' })),
    );
    expect(out.entities.map((e) => e.key)).toEqual(['p', 'q']);
  });

  it('a self loop with conflicting side data is a conflict', () => {
    const out = B(edge(row('a', 'a', { ft: 'X', tt: 'Y' })));
    expectIssue(out, 'duplicate_entity_conflict', {
      row: 2,
      column: 'to type',
      severity: 'error',
      table: 'edges',
    });
  });

  it('self_loop', () => {
    const out = B(edge(row('a', 'a')));
    expectIssue(out, 'self_loop', { row: 2, column: 'from', severity: 'warning', table: 'edges' });
  });

  it('duplicate_relationship keeps both with keys |1 and |2', () => {
    const out = B(edge(row('a', 'b', { note: 'x' }), row('a', 'b', { note: 'y' })));
    expectIssue(out, 'duplicate_relationship', {
      row: 3,
      column: 'from',
      severity: 'warning',
      table: 'edges',
    });
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:a|ships|b|1', 'rel:a|ships|b|2']);
  });

  it('identical_duplicate_merged and duplicate_relationship_conflict by supplied id', () => {
    const merged = B(edge(row('a', 'b', { id: 'r' }), row('a', 'b', { id: 'r' })));
    expectIssue(merged, 'identical_duplicate_merged', {
      row: 3,
      column: 'edge id',
      severity: 'warning',
      table: 'edges',
    });
    expect(merged.relationships).toHaveLength(1);
    expect(merged.counts.mergedRows).toBe(1);
    const conflict = B(edge(row('a', 'b', { id: 'r' }), row('a', 'c', { id: 'r' })));
    expectIssue(conflict, 'duplicate_relationship_conflict', {
      row: 3,
      column: 'edge id',
      severity: 'error',
      table: 'edges',
    });
    expect(conflict.entities.map((e) => e.key)).toEqual(['a', 'b']);
  });

  it('blank_type_defaulted for the relationship type and for entities with no type', () => {
    const out = B(edge(row('a', 'b', { ft: 'T', kind: '' })));
    expect(find(out, 'blank_type_defaulted').map((i) => [i.row, i.column])).toEqual([
      [2, 'kind'],
      [2, 'to type'],
    ]);
    expect(out.entities.find((e) => e.key === 'b')?.type).toBe('unknown');
    expect(out.relationships[0]?.type).toBe('unknown');
  });

  it('does not warn about entity types when no type column is mapped', () => {
    const out = validateModeB(
      {
        table: edge(row('a', 'b')),
        mapping: { ...B_MAP, sourceType: null, destinationType: null },
      },
      SKIP,
    );
    expect(find(out, 'blank_type_defaulted')).toEqual([]);
  });

  it('value_truncated for names and attributes', () => {
    const over = 'n'.repeat(MAX_CELL_CHARS + 1);
    const out = B(edge(row('a', 'b', { fn: over, note: over })));
    expect(find(out, 'value_truncated').map((i) => i.column)).toEqual(['from name', 'note']);
    // A truncated name is still over the model's name limit, so the edge row is skipped.
    expect(find(out, 'name_too_long').map((i) => i.column)).toEqual(['from name']);
    expect(out.counts.skippedRelationshipRows).toBe(1);
  });

  it('key_too_long for ids and supplied relationship id', () => {
    const long = 'k'.repeat(MAX_KEY_CHARS + 1);
    const out = B(edge(row(long, 'b'), row('a', long), row('a', 'b', { id: long })));
    expect(find(out, 'key_too_long').map((i) => [i.row, i.column])).toEqual([
      [2, 'from'],
      [3, 'to'],
      [4, 'edge id'],
    ]);
  });

  it('attributes_too_large', () => {
    const cols = Array.from({ length: 10 }, (_, i) => `c${String(i)}`);
    const cells = ['a', 'b', ...cols.map(() => 'v'.repeat(MAX_CELL_CHARS))];
    const out = validateModeB(
      {
        table: table(['s', 'd', ...cols], [cells]),
        mapping: {
          ...B_MAP,
          sourceType: null,
          destinationType: null,
          sourceName: null,
          destinationName: null,
          type: null,
          id: null,
          attributes: cols.map((_, i) => i + 2),
        },
      },
      SKIP,
    );
    expectIssue(out, 'attributes_too_large', {
      row: 2,
      column: '',
      severity: 'error',
      table: 'edges',
    });
  });

  it('id_case_or_whitespace_variant', () => {
    const out = B(edge(row('Alpha', 'b'), row('alpha', 'b')));
    expectIssue(out, 'id_case_or_whitespace_variant', {
      row: 3,
      column: 'from',
      severity: 'warning',
      table: 'edges',
    });
  });

  it('multiple simultaneous errors, skip counts and blocking', () => {
    const t = edge(row('', 'b'), row('a', 'b'), ['a'], row('c', ''), row('a', 'b'));
    const blocked = B(t, BLOCK);
    expect(blocked.blocking).toBe(true);
    expect(blocked.counts).toMatchObject({ errors: 3, warnings: 3, skippedRows: 0, entities: 0 });
    const skipped = B(t, SKIP);
    expect(skipped.counts).toMatchObject({
      entities: 2,
      relationships: 1,
      mergedRows: 1,
      skippedEntityRows: 0,
      skippedRelationshipRows: 3,
      skippedRows: 3,
    });
    expect(skipped.summary).toBe(
      'Skipped 3 rows: 0 entity rows and 3 relationship rows with errors.',
    );
    expect(skipped.issues.map((i) => [i.row, i.column, i.code])).toEqual([
      [2, 'from', 'empty_source'],
      [3, 'from type', 'blank_type_defaulted'],
      [3, 'to type', 'blank_type_defaulted'],
      [4, '', 'column_count_mismatch'],
      [5, 'to', 'empty_destination'],
      [6, 'from', 'identical_duplicate_merged'],
    ]);
    expect(JSON.stringify(B(t, SKIP))).toBe(JSON.stringify(skipped));
  });

  it('numbers rows without a header row from 1', () => {
    const out = B(table(B_HEADERS, [row('', 'b')], 1));
    expect(find(out, 'empty_source')[0]?.row).toBe(1);
  });
});

describe('identical duplicate relationship rows (R-2.4 AC4)', () => {
  const R = (...rows: string[][]): ValidationOutput => A(ent(E1, E2), rel(...rows));
  const mergedRows = (out: ValidationOutput): [number, string][] =>
    find(out, 'identical_duplicate_merged').map((i) => [i.row, i.column]);

  it('merges identical rows with the same supplied id with a warning', () => {
    const out = R(['e1', 'e2', 'T', 'r1', 'x'], ['e1', 'e2', 'T', 'r1', 'x']);
    expect(out.relationships.map((r) => r.key)).toEqual(['r1']);
    expect(mergedRows(out)).toEqual([[3, 'relationship id']]);
    expect(out.counts).toMatchObject({ errors: 0, warnings: 1, mergedRows: 1 });
    expect(find(out, 'identical_duplicate_merged')[0]?.severity).toBe('warning');
  });

  it('merges identical rows without supplied ids with a warning, in Mode A', () => {
    const out = R(
      ['e1', 'e2', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'x'],
    );
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:e1|t|e2|1']);
    expect(mergedRows(out)).toEqual([
      [3, 'source id'],
      [4, 'source id'],
    ]);
    expect(find(out, 'duplicate_relationship')).toEqual([]);
    expect(out.counts).toMatchObject({ errors: 0, warnings: 2, mergedRows: 2, relationships: 1 });
    expect(out.blocking).toBe(false);
  });

  it('merges identical rows without supplied ids with a warning, in Mode B', () => {
    const out = B(edge(row('a', 'b'), row('a', 'b')));
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:a|ships|b|1']);
    expect(find(out, 'identical_duplicate_merged').map((i) => [i.row, i.column])).toEqual([
      [3, 'from'],
    ]);
    expect(out.counts).toMatchObject({ errors: 0, mergedRows: 1, relationships: 1 });
    function row(from: string, to: string): string[] {
      return [from, to, '', '', '', '', 'ships', '', ''];
    }
  });

  it('treats rows with the same content but different attribute key order as identical', () => {
    const t = table(
      ['source id', 'destination id', 'relationship type', 'relationship id', 'p', 'q'],
      [
        ['e1', 'e2', 'T', '', '1', '2'],
        ['e1', 'e2', 'T', '', '1', '2'],
      ],
    );
    const out = validateModeA(
      { table: ent(E1, E2), mapping: E_MAP },
      {
        table: t,
        mapping: { source: 0, destination: 1, type: 2, id: 3, attributes: [5, 4] },
      },
      SKIP,
    );
    expect(out.relationships).toHaveLength(1);
    expect(out.counts.mergedRows).toBe(1);
  });

  it('reports an error for the same supplied id with conflicting source, destination, type or attributes', () => {
    const base = ['e1', 'e2', 'T', 'r1', 'x'];
    const variants: string[][] = [
      ['e2', 'e2', 'T', 'r1', 'x'],
      ['e1', 'e1', 'T', 'r1', 'x'],
      ['e1', 'e2', 'U', 'r1', 'x'],
      ['e1', 'e2', 'T', 'r1', 'y'],
    ];
    for (const v of variants) {
      const out = R(base, v);
      expect(find(out, 'duplicate_relationship_conflict').map((i) => [i.row, i.severity])).toEqual([
        [3, 'error'],
      ]);
      expect(find(out, 'identical_duplicate_merged')).toEqual([]);
      expect(out.blocking).toBe(false);
      expect(out.relationships).toHaveLength(1);
      expect(A(ent(E1, E2), rel(base, v), BLOCK).blocking).toBe(true);
    }
  });

  it('keeps rows with the same triple and different attributes as distinct, with a warning', () => {
    const out = R(['e1', 'e2', 'T', '', 'x'], ['e1', 'e2', 'T', '', 'y']);
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:e1|t|e2|1', 'rel:e1|t|e2|2']);
    expect(find(out, 'duplicate_relationship').map((i) => i.row)).toEqual([3]);
    expect(find(out, 'identical_duplicate_merged')).toEqual([]);
    expect(out.counts).toMatchObject({ errors: 0, warnings: 1, mergedRows: 0 });
  });

  it('does not merge repeated non-identical rows without ids, and keeps stable keys', () => {
    const out = R(
      ['e1', 'e2', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'y'],
      ['e1', 'e2', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'y'],
      ['e1', 'e2', 'T', '', 'z'],
    );
    expect(out.relationships.map((r) => [r.key, r.attributes.note])).toEqual([
      ['rel:e1|t|e2|1', 'x'],
      ['rel:e1|t|e2|2', 'y'],
      ['rel:e1|t|e2|3', 'z'],
    ]);
    expect(mergedRows(out)).toEqual([
      [4, 'source id'],
      [5, 'source id'],
    ]);
    expect(find(out, 'duplicate_relationship').map((i) => i.row)).toEqual([3, 6]);
  });

  it('handles multiple duplicate groups in one import with correct counts', () => {
    const out = R(
      ['e1', 'e2', 'T', '', 'x'],
      ['e2', 'e1', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'x'],
      ['e2', 'e1', 'T', '', 'x'],
      ['e1', 'e2', 'U', 'r9', 'x'],
      ['e1', 'e2', 'U', 'r9', 'x'],
      ['e1', 'e2', 'U', 'r9', 'conflict'],
    );
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:e1|t|e2|1', 'rel:e2|t|e1|1', 'r9']);
    expect(mergedRows(out)).toEqual([
      [4, 'source id'],
      [5, 'source id'],
      [7, 'relationship id'],
    ]);
    expect(out.counts).toMatchObject({
      errors: 1,
      warnings: 3,
      mergedRows: 3,
      relationships: 3,
      skippedRelationshipRows: 1,
    });
  });

  it('is deterministic across repeated runs', () => {
    const rows = [
      ['e1', 'e2', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'x'],
      ['e1', 'e2', 'T', '', 'y'],
    ];
    expect(JSON.stringify(R(...rows))).toBe(JSON.stringify(R(...rows)));
  });

  it('merges a later id-less row into an earlier row with a supplied id', () => {
    const out = R(['e1', 'e2', 'T', 'r1', 'x'], ['e1', 'e2', 'T', '', 'x']);
    expect(out.relationships.map((r) => r.key)).toEqual(['r1']);
    expect(mergedRows(out)).toEqual([[3, 'source id']]);
    expect(find(out, 'duplicate_relationship')).toEqual([]);
    expect(out.counts).toMatchObject({ errors: 0, warnings: 1, mergedRows: 1, relationships: 1 });
  });

  it('merges a later row with a supplied id into an earlier id-less row, keyed by the supplied id', () => {
    const out = R(['e1', 'e2', 'T', '', 'x'], ['e1', 'e2', 'T', 'r1', 'x']);
    expect(out.relationships.map((r) => r.key)).toEqual(['r1']);
    expect(mergedRows(out)).toEqual([[3, 'relationship id']]);
    expect(find(out, 'duplicate_relationship')).toEqual([]);
    expect(out.counts).toMatchObject({ errors: 0, warnings: 1, mergedRows: 1, relationships: 1 });
  });

  it('releases the withdrawn generated key slot so other generated keys match the other order', () => {
    const idless = ['e1', 'e2', 'T', '', 'x'];
    const other = ['e1', 'e2', 'T', '', 'y'];
    const another = ['e1', 'e2', 'T', '', 'z'];
    const idd = ['e1', 'e2', 'T', 'r1', 'x'];
    const late = R(idless, other, another, idd);
    const early = R(idd, idless, other, another);
    const keys = (o: ValidationOutput): [string, unknown][] =>
      o.relationships.map((r) => [r.key, r.attributes.note]);
    expect(keys(late)).toEqual([
      ['r1', 'x'],
      ['rel:e1|t|e2|1', 'y'],
      ['rel:e1|t|e2|2', 'z'],
    ]);
    expect(keys(early).sort()).toEqual(keys(late).sort());
    expect(late.counts.mergedRows).toBe(1);
  });

  it('merges several identical id-less rows and one row with a supplied id into one relationship', () => {
    const idless = ['e1', 'e2', 'T', '', 'x'];
    const idd = ['e1', 'e2', 'T', 'r1', 'x'];
    for (const rows of [
      [idless, idless, idd],
      [idless, idd, idless],
      [idd, idless, idless],
    ]) {
      const out = R(...rows);
      expect(out.relationships.map((r) => r.key)).toEqual(['r1']);
      expect(out.counts).toMatchObject({ errors: 0, warnings: 2, mergedRows: 2 });
    }
  });

  it('keeps two different supplied ids with identical content as distinct relationships', () => {
    const out = R(['e1', 'e2', 'T', 'r1', 'x'], ['e1', 'e2', 'T', 'r2', 'x']);
    expect(out.relationships.map((r) => r.key)).toEqual(['r1', 'r2']);
    expect(find(out, 'duplicate_relationship').map((i) => i.row)).toEqual([3]);
    expect(find(out, 'identical_duplicate_merged')).toEqual([]);
    const withIdless = R(
      ['e1', 'e2', 'T', 'r1', 'x'],
      ['e1', 'e2', 'T', 'r2', 'x'],
      ['e1', 'e2', 'T', '', 'x'],
    );
    expect(withIdless.relationships.map((r) => r.key)).toEqual(['r1', 'r2']);
    expect(withIdless.counts.mergedRows).toBe(1);
  });

  it('keeps a supplied id equal to a generated key a conflict with an id-less row', () => {
    const out = R(['e1', 'e2', 'T', '', 'x'], ['e1', 'e2', 'T', 'rel:e1|t|e2|1', 'x']);
    expect(find(out, 'duplicate_relationship_conflict').map((i) => i.row)).toEqual([3]);
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:e1|t|e2|1']);
  });

  it('does not merge rows that differ only by type label case', () => {
    const out = R(['e1', 'e2', 'Supplies', '', 'x'], ['e1', 'e2', 'supplies', 'r1', 'x']);
    expect(out.relationships.map((r) => r.key)).toEqual(['rel:e1|supplies|e2|1', 'r1']);
    expect(find(out, 'identical_duplicate_merged')).toEqual([]);
  });
});

describe('sample dataset', () => {
  function readCsv(file: string): ImportTable {
    const text = readFileSync(new URL(`../../data/sample/${file}`, import.meta.url), 'utf8');
    const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
    return table(
      (header ?? '').split(','),
      rows.map((r) => r.split(',')),
    );
  }

  it('validates with zero errors and warnings in Mode A and builds a valid graph', () => {
    const e = readCsv('entities.csv');
    const r = readCsv('relationships.csv');
    const out = validateModeA(
      { table: e, mapping: { id: 0, type: 1, name: 2, description: 3, attributes: [4] } },
      { table: r, mapping: { source: 0, destination: 1, type: 2, id: 3, attributes: [4] } },
      BLOCK,
    );
    expect(out.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(out.blocking).toBe(false);
    expect(out.counts.entities).toBe(e.rows.length);
    expect(out.counts.relationships).toBe(r.rows.length);
    const world: World = {
      id: 'sample',
      name: 'Sample',
      sourceLabel: 'Synthetic demo data',
      isSynthetic: true,
      schemaVersion: 1,
      flowTypes: ['goods'],
      entities: out.entities,
      relationships: out.relationships,
      createdAt: 0,
      revision: 1,
    };
    expect(buildGraph(world).ok).toBe(true);
  });
});
