/**
 * Import validation issues (R-2.4). Messages are fixed text: they name limits and columns but
 * never echo cell values.
 */
import { MAX_ATTRIBUTES_BYTES, MAX_CELL_CHARS, MAX_KEY_CHARS } from './limits';

export type IssueSeverity = 'error' | 'warning';

/** Which input table an issue refers to. Row numbers are relative to that table. */
export type IssueTable = 'entities' | 'relationships' | 'edges';

export const ISSUE_DEFINITIONS = {
  // Errors
  missing_required_field: ['error', 'A required field is not mapped to a column.'],
  column_shared_by_required_fields: [
    'error',
    'One column is mapped to more than one required field.',
  ],
  column_out_of_range: ['error', 'A mapped column does not exist in the file.'],
  column_count_mismatch: ['error', 'The row has a different number of cells than the header.'],
  empty_id: ['error', 'The id is empty.'],
  empty_source: ['error', 'The source id is empty.'],
  empty_destination: ['error', 'The destination id is empty.'],
  duplicate_entity_conflict: [
    'error',
    'The entity id appears more than once with conflicting content.',
  ],
  duplicate_relationship_conflict: [
    'error',
    'The relationship id appears more than once with conflicting content.',
  ],
  unknown_entity: ['error', 'The id does not match any entity.'],
  key_too_long: [
    'error',
    `The value is longer than ${String(MAX_KEY_CHARS)} characters, a technical safeguard for key and index size.`,
  ],
  name_too_long: [
    'error',
    `The name is longer than ${String(MAX_KEY_CHARS)} characters, a technical safeguard for the world model.`,
  ],
  attributes_too_large: [
    'error',
    `The attributes are larger than ${String(MAX_ATTRIBUTES_BYTES)} bytes when serialized, a technical safeguard for row size.`,
  ],
  // Warnings
  self_loop: ['warning', 'The relationship starts and ends at the same entity.'],
  duplicate_relationship: [
    'warning',
    'Another relationship has the same source, destination and type.',
  ],
  unused_entity: ['warning', 'The entity is not used by any relationship.'],
  blank_type_defaulted: ['warning', 'The type is blank and was set to unknown.'],
  value_truncated: [
    'warning',
    `The value was shortened to ${String(MAX_CELL_CHARS)} characters, a technical safeguard for row size.`,
  ],
  id_case_or_whitespace_variant: [
    'warning',
    'Another id differs from this one only by letter case or whitespace.',
  ],
  identical_duplicate_merged: [
    'warning',
    'An identical earlier row exists, so this row was merged into it.',
  ],
  attribute_column_collision: [
    'warning',
    'Two columns have the same attribute name after normalization, and the later value was used.',
  ],
  empty_attribute_column: ['warning', 'The attribute column name is empty after normalization.'],
} as const;

export type IssueCode = keyof typeof ISSUE_DEFINITIONS;

export interface Issue {
  readonly severity: IssueSeverity;
  readonly code: IssueCode;
  readonly table: IssueTable;
  /** 1-based CSV row number; 0 for issues about the mapping rather than a row. */
  readonly row: number;
  /** Column name, or "" when the issue concerns the whole row. */
  readonly column: string;
  readonly message: string;
}

export function makeIssue(code: IssueCode, table: IssueTable, row: number, column: string): Issue {
  const [severity, message] = ISSUE_DEFINITIONS[code];
  return { severity, code, table, row, column, message };
}

const TABLE_ORDER: Record<IssueTable, number> = { entities: 0, relationships: 1, edges: 2 };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic order: table, row, column, code. Does not mutate the input. */
export function sortIssues(issues: readonly Issue[]): Issue[] {
  return [...issues].sort(
    (a, b) =>
      TABLE_ORDER[a.table] - TABLE_ORDER[b.table] ||
      a.row - b.row ||
      compareText(a.column, b.column) ||
      compareText(a.code, b.code),
  );
}

/** Plain text for "export as text" (R-2.4 AC1): one line per issue. */
export function issuesToText(issues: readonly Issue[]): string {
  return sortIssues(issues)
    .map((i) => {
      const where = i.row === 0 ? i.table : `${i.table} row ${String(i.row)}`;
      const column = i.column === '' ? '' : ` column ${JSON.stringify(i.column)}`;
      return `${i.severity} [${i.code}] ${where}${column}: ${i.message}`;
    })
    .join('\n');
}
