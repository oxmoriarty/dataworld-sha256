import type { EdgeMapping, EntityMapping, RelationshipMapping } from '../../../core/ingest';

export type SlotId = 'entities' | 'relationships' | 'edges';

export interface FieldDef {
  /** Key in the mapping object. */
  readonly key: string;
  /** Name shown to the user; matches the field names in the mapping messages. */
  readonly label: string;
  readonly required: boolean;
}

export const ENTITY_FIELDS: readonly FieldDef[] = [
  { key: 'id', label: 'id', required: true },
  { key: 'type', label: 'type', required: true },
  { key: 'name', label: 'name', required: false },
  { key: 'description', label: 'description', required: false },
];

export const RELATIONSHIP_FIELDS: readonly FieldDef[] = [
  { key: 'source', label: 'source id', required: true },
  { key: 'destination', label: 'destination id', required: true },
  { key: 'type', label: 'relationship type', required: false },
  { key: 'id', label: 'relationship id', required: false },
];

export const EDGE_FIELDS: readonly FieldDef[] = [
  { key: 'source', label: 'source id', required: true },
  { key: 'destination', label: 'destination id', required: true },
  { key: 'sourceType', label: 'source type', required: false },
  { key: 'destinationType', label: 'destination type', required: false },
  { key: 'sourceName', label: 'source name', required: false },
  { key: 'destinationName', label: 'destination name', required: false },
  { key: 'type', label: 'relationship type', required: false },
  { key: 'id', label: 'relationship id', required: false },
];

export const SLOT_TITLES: Record<SlotId, string> = {
  entities: 'Entities file',
  relationships: 'Relationships file',
  edges: 'Edges file',
};

export type AnyMapping = EntityMapping | RelationshipMapping | EdgeMapping;

export const fieldsFor = (slot: SlotId): readonly FieldDef[] =>
  slot === 'entities'
    ? ENTITY_FIELDS
    : slot === 'relationships'
      ? RELATIONSHIP_FIELDS
      : EDGE_FIELDS;

/** Value of one mapped field, or null. */
export function fieldValue(mapping: AnyMapping, key: string): number | null {
  const value = (mapping as unknown as Record<string, unknown>)[key];
  return typeof value === 'number' ? value : null;
}

/**
 * Sets one field. A column that becomes a field is removed from the attribute columns, because
 * a column is either a field or an attribute.
 */
export function withField<M extends AnyMapping>(mapping: M, key: string, column: number | null): M {
  return {
    ...mapping,
    [key]: column,
    attributes:
      column === null ? mapping.attributes : mapping.attributes.filter((a) => a !== column),
  };
}

export function mappedColumns(mapping: AnyMapping, fields: readonly FieldDef[]): Set<number> {
  const out = new Set<number>();
  for (const f of fields) {
    const v = fieldValue(mapping, f.key);
    if (v !== null) out.add(v);
  }
  return out;
}
