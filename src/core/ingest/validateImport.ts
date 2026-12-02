/**
 * Validation engine for imported tables (R-2.4, R-2.5 AC3). Pure and deterministic: the same
 * input always gives the same issues, entities and relationships. It never throws on malformed
 * input and never drops a row without reporting it.
 *
 * Mode A takes an entity table and a relationship table. Mode B takes one edge table and derives
 * the entities from the source and destination columns.
 *
 * Reading of R-2.4 AC4 against R-2.5: rows that supply the same relationship id and have identical
 * content are merged with a warning, and the same id with different content is an error. Rows
 * that supply no id are distinct relationships even when their triple repeats; they get the
 * generated keys `...|1`, `...|2` and a duplicate_relationship warning.
 */
import { createAttributes } from '../model/serialize';
import type { Attributes, Entity, Relationship } from '../model/types';
import { type Issue, type IssueCode, makeIssue, type IssueTable, sortIssues } from './importIssues';
import {
  type ColumnIndex,
  type EdgeMapping,
  type EntityMapping,
  type ImportRow,
  type ImportTable,
  type MappingIssue,
  type RelationshipMapping,
  columnName,
  validateEdgeMapping,
  validateEntityMapping,
  validateRelationshipMapping,
} from './mapping';
import {
  type NormalizedType,
  attributesTooLarge,
  buildAttributes,
  keyTooLong,
  normalizeAttributeKey,
  normalizeId,
  normalizeText,
  normalizeType,
  relationshipKey,
} from './normalize';

export interface ValidateOptions {
  /** Skip rows that have errors instead of blocking the whole import. */
  readonly skipInvalid: boolean;
}

export interface ImportCounts {
  readonly entities: number;
  readonly relationships: number;
  readonly errors: number;
  readonly warnings: number;
  readonly skippedEntityRows: number;
  readonly skippedRelationshipRows: number;
  readonly skippedRows: number;
  /** Rows merged into an identical earlier row (not skipped, not lost). */
  readonly mergedRows: number;
}

export interface ValidationOutput {
  /** True when nothing may be built: errors exist and skipInvalid is off, or the mapping is invalid. */
  readonly blocking: boolean;
  readonly issues: readonly Issue[];
  /** Normalized, valid entities. Empty when blocking. */
  readonly entities: readonly Entity[];
  /** Normalized, valid relationships. Empty when blocking. */
  readonly relationships: readonly Relationship[];
  readonly counts: ImportCounts;
  /** Fixed-text summary, including exactly how many rows were skipped (R-2.4 AC3). */
  readonly summary: string;
}

export interface ImportSource<M> {
  readonly table: ImportTable;
  readonly mapping: M;
}

type Severity = Issue['severity'];

const plural = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

function cell(row: ImportRow, index: ColumnIndex): string {
  return index === null ? '' : (row.cells[index] ?? '');
}

/** Collects the issues of one row. */
class RowIssues {
  readonly list: Issue[] = [];
  constructor(
    private readonly table: IssueTable,
    private readonly row: number,
  ) {}
  add(code: IssueCode, column: string): void {
    this.list.push(makeIssue(code, this.table, this.row, column));
  }
  get hasError(): boolean {
    return this.list.some((i) => i.severity === ('error' satisfies Severity));
  }
}

/** Normalized text field; reports truncation. */
function readText(
  row: ImportRow,
  index: ColumnIndex,
  headers: readonly string[],
  out: RowIssues,
): string {
  if (index === null) return '';
  const t = normalizeText(cell(row, index));
  if (t.truncated) out.add('value_truncated', columnName(headers, index));
  return t.value;
}

/** Entity name: like readText, and reports a name over the model's name limit. */
function readName(
  row: ImportRow,
  index: ColumnIndex,
  headers: readonly string[],
  out: RowIssues,
): string {
  const name = readText(row, index, headers, out);
  if (index !== null && keyTooLong(name)) out.add('name_too_long', columnName(headers, index));
  return name;
}

/** Type field; reports key length of both slug and label. Returns null for a blank cell. */
function readType(
  row: ImportRow,
  index: ColumnIndex,
  headers: readonly string[],
  out: RowIssues,
): NormalizedType | null {
  if (index === null) return null;
  const raw = cell(row, index);
  if (normalizeId(raw) === '') return null;
  const t = normalizeType(raw);
  if (keyTooLong(t.type) || keyTooLong(t.typeLabel)) {
    out.add('key_too_long', columnName(headers, index));
  }
  return t;
}

function readAttributes(
  row: ImportRow,
  columns: readonly number[],
  headers: readonly string[],
  out: RowIssues,
): Attributes {
  const result = buildAttributes(columns.map((i) => [headers[i] ?? '', cell(row, i)] as const));
  const columnFor = (key: string, last: boolean): string => {
    let found: number | undefined;
    for (const i of columns) {
      if (normalizeAttributeKey(headers[i] ?? '') !== key) continue;
      found = i;
      if (!last) break;
    }
    return found === undefined ? '' : columnName(headers, found);
  };
  for (const key of result.truncatedKeys) out.add('value_truncated', columnFor(key, false));
  for (const key of result.collidedKeys)
    out.add('attribute_column_collision', columnFor(key, true));
  if (result.hasEmptyKey) out.add('empty_attribute_column', columnFor('', false));
  if (attributesTooLarge(result.attributes)) out.add('attributes_too_large', '');
  return result.attributes;
}

function attributesSignature(attributes: Attributes): unknown {
  return Object.keys(attributes)
    .sort()
    .map((k) => [k, attributes[k]]);
}

/** Checks a normalized id: empty and key length. Returns false when the id is unusable. */
function checkId(id: string, emptyCode: IssueCode, column: string, out: RowIssues): boolean {
  if (id === '') {
    out.add(emptyCode, column);
    return false;
  }
  if (keyTooLong(id)) {
    out.add('key_too_long', column);
    return false;
  }
  return true;
}

/** Ids that differ only by case or whitespace (R-2.4 warning). Ids stay case-sensitive. */
class VariantIndex {
  private readonly firstByVariant = new Map<string, string>();
  /** Returns true when a different id with the same variant form was already registered. */
  register(id: string): boolean {
    const variant = id.toLowerCase().replace(/\s+/gu, '');
    const first = this.firstByVariant.get(variant);
    if (first === undefined) {
      this.firstByVariant.set(variant, id);
      return false;
    }
    return first !== id;
  }
}

interface RelationshipDraft {
  readonly source: string;
  readonly destination: string;
  readonly type: NormalizedType;
  readonly suppliedId: string | null;
  readonly attributes: Attributes;
  readonly sourceColumn: string;
  readonly idColumn: string;
}

/** Assigns keys, merges identical duplicates (with or without a supplied id), and finds conflicts. */
class RelationshipAcceptor {
  readonly relationships: Relationship[] = [];
  mergedRows = 0;
  private readonly byKey = new Map<string, { supplied: boolean; signature: string }>();
  private readonly indexByKey = new Map<string, number>();
  /** Generated keys per `rel:<s>|<t>|<d>` prefix, in counter order (slot n is index n - 1). */
  private readonly generatedByPrefix = new Map<string, string[]>();
  private readonly triples = new Set<string>();
  /** Content signature to the generated key of the accepted row that had no supplied id. */
  private readonly generatedBySignature = new Map<string, string>();
  /** Content signature to the first accepted supplied id with that content. */
  private readonly suppliedBySignature = new Map<string, string>();

  /** Returns false when the row has an error. Adds to `out`; call only when `out` has no error. */
  accept(draft: RelationshipDraft, out: RowIssues): boolean {
    const { source, destination, type, suppliedId } = draft;
    const signature = JSON.stringify([
      source,
      type.type,
      type.typeLabel,
      destination,
      attributesSignature(draft.attributes),
    ]);
    if (
      suppliedId === null &&
      (this.generatedBySignature.has(signature) || this.suppliedBySignature.has(signature))
    ) {
      out.add('identical_duplicate_merged', draft.sourceColumn);
      this.mergedRows += 1;
      return true;
    }
    const counterKey = relationshipKey(source, type.type, destination, 0);
    const generated = this.generatedByPrefix.get(counterKey) ?? [];
    const n = generated.length + 1;
    const key = suppliedId ?? relationshipKey(source, type.type, destination, n);
    if (suppliedId === null && keyTooLong(key)) {
      out.add('key_too_long', draft.sourceColumn);
      return false;
    }
    const existing = this.byKey.get(key);
    if (existing !== undefined) {
      if (suppliedId !== null && existing.supplied && existing.signature === signature) {
        out.add('identical_duplicate_merged', draft.idColumn);
        this.mergedRows += 1;
        return true;
      }
      out.add(
        'duplicate_relationship_conflict',
        suppliedId !== null ? draft.idColumn : draft.sourceColumn,
      );
      return false;
    }
    if (suppliedId !== null) {
      const earlierGenerated = this.generatedBySignature.get(signature);
      if (earlierGenerated !== undefined) {
        this.adoptSuppliedId(earlierGenerated, suppliedId, signature, counterKey);
        out.add('identical_duplicate_merged', draft.idColumn);
        this.mergedRows += 1;
        return true;
      }
    }
    this.byKey.set(key, { supplied: suppliedId !== null, signature });
    if (suppliedId === null) {
      generated.push(key);
      this.generatedByPrefix.set(counterKey, generated);
      this.generatedBySignature.set(signature, key);
    } else if (!this.suppliedBySignature.has(signature)) {
      this.suppliedBySignature.set(signature, suppliedId);
    }
    const triple = JSON.stringify([source, destination, type.type]);
    if (this.triples.has(triple)) out.add('duplicate_relationship', draft.sourceColumn);
    this.triples.add(triple);
    if (source === destination) out.add('self_loop', draft.sourceColumn);
    this.indexByKey.set(key, this.relationships.length);
    this.relationships.push({
      key,
      type: type.type,
      typeLabel: type.typeLabel,
      source,
      destination,
      attributes: draft.attributes,
    });
    return true;
  }

  /**
   * Re-keys an earlier id-less relationship to a later supplied id with identical content.
   * The generated key is withdrawn and its counter slot is released: later generated keys with
   * the same prefix shift down, so the result matches the order where the supplied id came first.
   */
  private adoptSuppliedId(
    generatedKey: string,
    suppliedId: string,
    signature: string,
    counterKey: string,
  ): void {
    const slots = this.generatedByPrefix.get(counterKey) ?? [];
    const slot = slots.indexOf(generatedKey);
    slots.splice(slot, 1);
    this.generatedBySignature.delete(signature);
    this.byKey.delete(generatedKey);
    const index = this.indexByKey.get(generatedKey) ?? 0;
    this.indexByKey.delete(generatedKey);
    this.rekey(index, suppliedId);
    this.byKey.set(suppliedId, { supplied: true, signature });
    this.suppliedBySignature.set(signature, suppliedId);
    for (let i = slot; i < slots.length; i += 1) {
      const oldKey = slots[i] ?? '';
      const at = this.indexByKey.get(oldKey) ?? 0;
      const entry = this.byKey.get(oldKey);
      const newKey = relationshipKey(
        this.relationships[at]?.source ?? '',
        this.relationships[at]?.type ?? '',
        this.relationships[at]?.destination ?? '',
        i + 1,
      );
      this.byKey.delete(oldKey);
      this.indexByKey.delete(oldKey);
      this.rekey(at, newKey);
      if (entry !== undefined) {
        this.byKey.set(newKey, entry);
        if (this.generatedBySignature.get(entry.signature) === oldKey) {
          this.generatedBySignature.set(entry.signature, newKey);
        }
      }
      slots[i] = newKey;
    }
  }

  private rekey(index: number, key: string): void {
    const current = this.relationships[index];
    if (current === undefined) return;
    this.relationships[index] = { ...current, key };
    this.indexByKey.set(key, index);
  }
}

function mappingOutput(
  table: IssueTable,
  mappingIssues: readonly MappingIssue[],
  options: ValidateOptions,
): ValidationOutput {
  const issues = sortIssues(
    mappingIssues.map((m) => makeIssue(m.code, table, 0, m.fields.join(', '))),
  );
  return finish(issues, [], [], { entityRows: 0, relationshipRows: 0, merged: 0 }, options, true);
}

interface Skips {
  entityRows: number;
  relationshipRows: number;
  merged: number;
}

function finish(
  issues: readonly Issue[],
  entities: readonly Entity[],
  relationships: readonly Relationship[],
  skips: Skips,
  options: ValidateOptions,
  forceBlock: boolean,
): ValidationOutput {
  const sorted = sortIssues(issues);
  const errors = sorted.filter((i) => i.severity === 'error').length;
  const warnings = sorted.length - errors;
  const blocking = forceBlock || (errors > 0 && !options.skipInvalid);
  const skippedRows = blocking ? 0 : skips.entityRows + skips.relationshipRows;
  let summary: string;
  if (blocking) {
    summary = `Import is blocked by ${plural(errors, 'error')}. Nothing was imported. Choose to skip invalid rows to import the valid rows.`;
  } else if (skippedRows > 0) {
    summary = `Skipped ${plural(skippedRows, 'row')}: ${plural(skips.entityRows, 'entity row')} and ${plural(skips.relationshipRows, 'relationship row')} with errors.`;
  } else {
    summary = 'No rows were skipped.';
  }
  return {
    blocking,
    issues: sorted,
    entities: blocking ? [] : entities,
    relationships: blocking ? [] : relationships,
    counts: {
      entities: blocking ? 0 : entities.length,
      relationships: blocking ? 0 : relationships.length,
      errors,
      warnings,
      skippedEntityRows: blocking ? 0 : skips.entityRows,
      skippedRelationshipRows: blocking ? 0 : skips.relationshipRows,
      skippedRows,
      mergedRows: skips.merged,
    },
    summary,
  };
}

/** Mode A: entity table plus relationship table. */
export function validateModeA(
  entitySource: ImportSource<EntityMapping>,
  relationshipSource: ImportSource<RelationshipMapping>,
  options: ValidateOptions,
): ValidationOutput {
  const mappingIssues = [
    ...validateEntityMapping(entitySource.mapping, entitySource.table.headers).map(
      (m) => ['entities', m] as const,
    ),
    ...validateRelationshipMapping(
      relationshipSource.mapping,
      relationshipSource.table.headers,
    ).map((m) => ['relationships', m] as const),
  ];
  if (mappingIssues.length > 0) {
    const issues = mappingIssues.map(([table, m]) =>
      makeIssue(m.code, table, 0, m.fields.join(', ')),
    );
    return finish(issues, [], [], { entityRows: 0, relationshipRows: 0, merged: 0 }, options, true);
  }

  const issues: Issue[] = [];
  const skips: Skips = { entityRows: 0, relationshipRows: 0, merged: 0 };

  // Entities first.
  const { table: et, mapping: em } = entitySource;
  const entities = new Map<
    string,
    { entity: Entity; signature: string; row: number; idColumn: string }
  >();
  const variants = new VariantIndex();
  const idColumn = em.id === null ? '' : columnName(et.headers, em.id);
  for (const row of et.rows) {
    const out = new RowIssues('entities', row.row);
    if (row.cells.length !== et.headers.length) {
      out.add('column_count_mismatch', '');
    } else {
      const id = normalizeId(cell(row, em.id));
      const idOk = checkId(id, 'empty_id', idColumn, out);
      const readTypeResult = readType(row, em.type, et.headers, out);
      if (readTypeResult === null && em.type !== null) {
        out.add('blank_type_defaulted', columnName(et.headers, em.type));
      }
      const type = readTypeResult ?? normalizeType('');
      const name = readName(row, em.name, et.headers, out);
      const description = readText(row, em.description, et.headers, out);
      const attributes = readAttributes(row, em.attributes, et.headers, out);
      if (idOk && !out.hasError) {
        const entity: Entity = {
          key: id,
          type: type.type,
          typeLabel: type.typeLabel,
          name: name === '' ? id : name,
          ...(description === '' ? {} : { description }),
          attributes,
        };
        const signature = JSON.stringify([
          entity.type,
          entity.typeLabel,
          entity.name,
          entity.description ?? null,
          attributesSignature(attributes),
        ]);
        const existing = entities.get(id);
        if (existing === undefined) {
          if (variants.register(id)) out.add('id_case_or_whitespace_variant', idColumn);
          entities.set(id, { entity, signature, row: row.row, idColumn });
        } else if (existing.signature === signature) {
          out.add('identical_duplicate_merged', idColumn);
          skips.merged += 1;
        } else {
          out.add('duplicate_entity_conflict', idColumn);
        }
      }
    }
    if (out.hasError) skips.entityRows += 1;
    issues.push(...out.list);
  }

  // Relationships.
  const { table: rt, mapping: rm } = relationshipSource;
  const acceptor = new RelationshipAcceptor();
  const referenced = new Set<string>();
  const sourceColumn = columnName(rt.headers, rm.source ?? 0);
  const destinationColumn = columnName(rt.headers, rm.destination ?? 0);
  const idCol = rm.id === null ? sourceColumn : columnName(rt.headers, rm.id);
  for (const row of rt.rows) {
    const out = new RowIssues('relationships', row.row);
    if (row.cells.length !== rt.headers.length) {
      out.add('column_count_mismatch', '');
    } else {
      const source = normalizeId(cell(row, rm.source));
      const destination = normalizeId(cell(row, rm.destination));
      const sourceOk = checkId(source, 'empty_source', sourceColumn, out);
      const destinationOk = checkId(destination, 'empty_destination', destinationColumn, out);
      if (sourceOk && !entities.has(source)) out.add('unknown_entity', sourceColumn);
      if (destinationOk && !entities.has(destination)) out.add('unknown_entity', destinationColumn);
      const type = readType(row, rm.type, rt.headers, out);
      if (rm.type !== null && type === null) {
        out.add('blank_type_defaulted', columnName(rt.headers, rm.type));
      }
      let suppliedId: string | null = null;
      if (rm.id !== null) {
        const id = normalizeId(cell(row, rm.id));
        if (id !== '') {
          suppliedId = id;
          if (keyTooLong(id)) out.add('key_too_long', idCol);
        }
      }
      const attributes = readAttributes(row, rm.attributes, rt.headers, out);
      if (!out.hasError) {
        const accepted = acceptor.accept(
          {
            source,
            destination,
            type: type ?? normalizeType(''),
            suppliedId,
            attributes,
            sourceColumn,
            idColumn: idCol,
          },
          out,
        );
        if (accepted) {
          referenced.add(source);
          referenced.add(destination);
        }
      }
    }
    if (out.hasError) skips.relationshipRows += 1;
    issues.push(...out.list);
  }
  skips.merged += acceptor.mergedRows;

  for (const [id, info] of entities) {
    if (!referenced.has(id)) {
      issues.push(makeIssue('unused_entity', 'entities', info.row, info.idColumn));
    }
  }
  return finish(
    issues,
    [...entities.values()].map((e) => e.entity),
    acceptor.relationships,
    skips,
    options,
    false,
  );
}

interface Derived {
  type: NormalizedType | null;
  name: string | null;
  firstRow: number;
  warnColumn: string | null;
}

/** Mode B: one edge table; entities are derived from the source and destination columns. */
export function validateModeB(
  source: ImportSource<EdgeMapping>,
  options: ValidateOptions,
): ValidationOutput {
  const { table, mapping: m } = source;
  const mappingIssues = validateEdgeMapping(m, table.headers);
  if (mappingIssues.length > 0) return mappingOutput('edges', mappingIssues, options);

  const issues: Issue[] = [];
  const skips: Skips = { entityRows: 0, relationshipRows: 0, merged: 0 };
  const acceptor = new RelationshipAcceptor();
  const registry = new Map<string, Derived>();
  const variants = new VariantIndex();
  const h = table.headers;
  const sourceColumn = columnName(h, m.source ?? 0);
  const destinationColumn = columnName(h, m.destination ?? 0);
  const idCol = m.id === null ? sourceColumn : columnName(h, m.id);
  const typeColumnFor = (index: ColumnIndex): string | null =>
    index === null ? null : columnName(h, index);
  const anyTypeColumn = m.sourceType !== null || m.destinationType !== null;

  for (const row of table.rows) {
    const out = new RowIssues('edges', row.row);
    if (row.cells.length !== h.length) {
      out.add('column_count_mismatch', '');
    } else {
      const ids = [
        normalizeId(cell(row, m.source)),
        normalizeId(cell(row, m.destination)),
      ] as const;
      const sourceOk = checkId(ids[0], 'empty_source', sourceColumn, out);
      const destinationOk = checkId(ids[1], 'empty_destination', destinationColumn, out);
      const sides = [
        {
          id: ids[0],
          ok: sourceOk,
          typeIndex: m.sourceType,
          nameIndex: m.sourceName,
          idColumn: sourceColumn,
        },
        {
          id: ids[1],
          ok: destinationOk,
          typeIndex: m.destinationType,
          nameIndex: m.destinationName,
          idColumn: destinationColumn,
        },
      ];
      const pending = new Map<string, Derived>();
      for (const side of sides) {
        const type = readType(row, side.typeIndex, h, out);
        const name = readName(row, side.nameIndex, h, out);
        if (!side.ok) continue;
        const known = pending.get(side.id) ?? registry.get(side.id);
        const warnColumn =
          typeColumnFor(side.typeIndex) ??
          typeColumnFor(side === sides[0] ? m.destinationType : m.sourceType);
        const current: Derived = known
          ? { ...known }
          : { type: null, name: null, firstRow: row.row, warnColumn };
        if (type !== null) {
          if (current.type === null) current.type = type;
          else if (current.type.type !== type.type) {
            out.add('duplicate_entity_conflict', columnName(h, side.typeIndex ?? 0));
          }
        }
        if (name !== '') {
          if (current.name === null) current.name = name;
          else if (current.name !== name) {
            out.add('duplicate_entity_conflict', columnName(h, side.nameIndex ?? 0));
          }
        }
        pending.set(side.id, current);
      }
      const relType = readType(row, m.type, h, out);
      if (m.type !== null && relType === null)
        out.add('blank_type_defaulted', columnName(h, m.type));
      let suppliedId: string | null = null;
      if (m.id !== null) {
        const id = normalizeId(cell(row, m.id));
        if (id !== '') {
          suppliedId = id;
          if (keyTooLong(id)) out.add('key_too_long', idCol);
        }
      }
      const attributes = readAttributes(row, m.attributes, h, out);
      if (!out.hasError) {
        const accepted = acceptor.accept(
          {
            source: ids[0],
            destination: ids[1],
            type: relType ?? normalizeType(''),
            suppliedId,
            attributes,
            sourceColumn,
            idColumn: idCol,
          },
          out,
        );
        if (accepted) {
          for (const side of sides) {
            const derived = pending.get(side.id);
            if (derived === undefined) continue;
            if (!registry.has(side.id) && variants.register(side.id)) {
              out.add('id_case_or_whitespace_variant', side.idColumn);
            }
            registry.set(side.id, derived);
          }
        }
      }
    }
    if (out.hasError) skips.relationshipRows += 1;
    issues.push(...out.list);
  }
  skips.merged += acceptor.mergedRows;

  const entities: Entity[] = [];
  for (const [id, d] of registry) {
    const type = d.type ?? normalizeType('');
    if (d.type === null && anyTypeColumn && d.warnColumn !== null) {
      issues.push(makeIssue('blank_type_defaulted', 'edges', d.firstRow, d.warnColumn));
    }
    entities.push({
      key: id,
      type: type.type,
      typeLabel: type.typeLabel,
      name: d.name ?? id,
      attributes: createAttributes([]),
    });
  }
  return finish(issues, entities, acceptor.relationships, skips, options, false);
}
