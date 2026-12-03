/**
 * Payload (`data`) builders for the three event types (R-8.1, design 10.5). Fixed v1 schema;
 * changing any field name, order rule or omission rule changes hashes, so it needs a new
 * schemaVersion. Documented in design.md 10.5.
 *
 *   scenario_report:     { counts: { affected, affectedRelationships, disrupted },
 *                          datasetHash, disrupted: [..], affected: [..],
 *                          affectedRelationships: [..], flowTypes: [..] }
 *   entity_state_change: { entityKey, newState, previousState, note? }
 *   dataset_snapshot:    { counts: { entities, relationships }, datasetHash }
 *
 * Decisions:
 * - All lists are NFC-normalized, then sorted by UTF-16 code units. Order of the input never
 *   matters. Duplicates are rejected, not merged. `flowTypes` is a set, so it is sorted too.
 * - Counts are derived from the lists, so they cannot disagree with them.
 * - `note` is omitted when absent (never null). A present note must be 1 to 280 Unicode code
 *   points after NFC; an empty or longer note is rejected, never truncated.
 * - States are 'operational' or 'offline' (design 4.1). Equal previous and new state is rejected:
 *   it is not a change.
 * - `datasetHash` inside data repeats the envelope's worldDatasetHash for scenario_report and
 *   dataset_snapshot, as design 10.5 lists it. Builders in createEvent.ts use one value for both.
 * - No names, descriptions, source labels, emails or Supabase ids are accepted or emitted: the
 *   builders take keys, states, hashes and counts only.
 */
import { err, ok, type Result } from '../result/result';
import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { isHex32 } from './hash';
import type { Hex32 } from './envelope';

export const OPERATIONAL_STATES = ['operational', 'offline'] as const;
export type OperationalState = (typeof OPERATIONAL_STATES)[number];
export const NOTE_MAX_LENGTH = 280;

export interface ScenarioReportInput {
  readonly datasetHash: string;
  readonly disrupted: readonly string[];
  readonly affected: readonly string[];
  readonly affectedRelationships: readonly string[];
  readonly flowTypes: readonly string[];
}

export interface EntityStateChangeInput {
  readonly entityKey: string;
  readonly previousState: string;
  readonly newState: string;
  readonly note?: string | undefined;
}

export interface DatasetSnapshotInput {
  readonly datasetHash: string;
  readonly entityCount: number;
  readonly relationshipCount: number;
}

export interface ScenarioReportData {
  readonly counts: {
    readonly affected: number;
    readonly affectedRelationships: number;
    readonly disrupted: number;
  };
  readonly datasetHash: Hex32;
  readonly disrupted: readonly string[];
  readonly affected: readonly string[];
  readonly affectedRelationships: readonly string[];
  readonly flowTypes: readonly string[];
}

export interface EntityStateChangeData {
  readonly entityKey: string;
  readonly newState: OperationalState;
  readonly previousState: OperationalState;
  readonly note?: string;
}

export interface DatasetSnapshotData {
  readonly counts: { readonly entities: number; readonly relationships: number };
  readonly datasetHash: Hex32;
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stringList(
  value: unknown,
  field: string,
  issues: ValidationIssue[],
  allowEmptyItems: boolean,
): string[] {
  if (!Array.isArray(value)) {
    issues.push({ field, issue: 'not_an_array' });
    return [];
  }
  const items: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'string' || (!allowEmptyItems && item.length === 0)) {
      issues.push({ field, issue: 'invalid_item' });
      return [];
    }
    items.push(item.normalize('NFC'));
  }
  items.sort(byCodeUnit);
  for (let i = 1; i < items.length; i++) {
    if (items[i] === items[i - 1]) {
      issues.push({ field, issue: 'duplicate' });
      break;
    }
  }
  return items;
}

function checkHash(value: unknown, field: string, issues: ValidationIssue[]): Hex32 {
  if (!isHex32(value)) issues.push({ field, issue: 'invalid' });
  return value as Hex32;
}

function checkCount(value: unknown, field: string, issues: ValidationIssue[]): number {
  if (!(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) {
    issues.push({ field, issue: 'invalid' });
  }
  return value as number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function get(input: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(input, key) ? input[key] : undefined;
}

export function buildScenarioReportData(
  input: ScenarioReportInput,
): Result<ScenarioReportData, ValidationError> {
  if (!isRecord(input)) return err(validation([{ field: 'input', issue: 'not_an_object' }]));
  const issues: ValidationIssue[] = [];
  const datasetHash = checkHash(get(input, 'datasetHash'), 'datasetHash', issues);
  const disrupted = stringList(get(input, 'disrupted'), 'disrupted', issues, false);
  const affected = stringList(get(input, 'affected'), 'affected', issues, false);
  const rels = stringList(
    get(input, 'affectedRelationships'),
    'affectedRelationships',
    issues,
    false,
  );
  const flowTypes = stringList(get(input, 'flowTypes'), 'flowTypes', issues, false);
  if (issues.length > 0) return err(validation(issues));
  return ok({
    counts: {
      affected: affected.length,
      affectedRelationships: rels.length,
      disrupted: disrupted.length,
    },
    datasetHash,
    disrupted,
    affected,
    affectedRelationships: rels,
    flowTypes,
  });
}

function isState(v: unknown): v is OperationalState {
  return OPERATIONAL_STATES.some((s) => s === v);
}

export function buildEntityStateChangeData(
  input: EntityStateChangeInput,
): Result<EntityStateChangeData, ValidationError> {
  if (!isRecord(input)) return err(validation([{ field: 'input', issue: 'not_an_object' }]));
  const issues: ValidationIssue[] = [];
  const key = get(input, 'entityKey');
  if (typeof key !== 'string' || key.length === 0) {
    issues.push({ field: 'entityKey', issue: 'invalid' });
  }
  const previous = get(input, 'previousState');
  const next = get(input, 'newState');
  if (!isState(previous)) issues.push({ field: 'previousState', issue: 'invalid' });
  if (!isState(next)) issues.push({ field: 'newState', issue: 'invalid' });
  if (isState(previous) && isState(next) && previous === next) {
    issues.push({ field: 'newState', issue: 'unchanged' });
  }
  const rawNote = get(input, 'note');
  let note: string | undefined;
  if (rawNote !== undefined) {
    if (typeof rawNote !== 'string') {
      issues.push({ field: 'note', issue: 'invalid' });
    } else {
      note = rawNote.normalize('NFC');
      if (note.length === 0) issues.push({ field: 'note', issue: 'empty' });
      else if (Array.from(note).length > NOTE_MAX_LENGTH)
        issues.push({ field: 'note', issue: 'too_long' });
    }
  }
  if (issues.length > 0) return err(validation(issues));
  return ok({
    entityKey: (key as string).normalize('NFC'),
    newState: next as OperationalState,
    previousState: previous as OperationalState,
    ...(note === undefined ? {} : { note }),
  });
}

export function buildDatasetSnapshotData(
  input: DatasetSnapshotInput,
): Result<DatasetSnapshotData, ValidationError> {
  if (!isRecord(input)) return err(validation([{ field: 'input', issue: 'not_an_object' }]));
  const issues: ValidationIssue[] = [];
  const datasetHash = checkHash(get(input, 'datasetHash'), 'datasetHash', issues);
  const entities = checkCount(get(input, 'entityCount'), 'entityCount', issues);
  const relationships = checkCount(get(input, 'relationshipCount'), 'relationshipCount', issues);
  if (issues.length > 0) return err(validation(issues));
  return ok({ counts: { entities, relationships }, datasetHash });
}
