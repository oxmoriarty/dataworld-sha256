/**
 * Header-name suggestions for the mapping step (R-2.3 AC1). A suggestion is a case-insensitive
 * exact or simple synonym match on the normalized header. Suggestions are only proposals: the
 * caller shows them and applies them only when the user asks. Each column is suggested for at
 * most one field, and required fields are matched before optional ones, so a suggestion never
 * breaks the "one column, one required field" rule.
 */
import type { ColumnIndex, EdgeMapping, EntityMapping, RelationshipMapping } from './mapping';

/** Lowercase, with every run of non-alphanumeric characters turned into one space. */
export function headerKey(header: string): string {
  return header
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

type Synonyms = Readonly<Record<string, readonly string[]>>;

const ENTITY_SYNONYMS: Synonyms = {
  id: ['id', 'entity id', 'key', 'entity key', 'identifier', 'node id', 'node'],
  type: ['type', 'entity type', 'category', 'kind', 'node type', 'class'],
  name: ['name', 'entity name', 'label', 'title', 'node name'],
  description: ['description', 'desc', 'details', 'notes', 'note', 'comment'],
};

const RELATIONSHIP_SYNONYMS: Synonyms = {
  source: ['source id', 'source', 'from', 'from id', 'src', 'origin', 'start', 'supplier id'],
  destination: [
    'destination id',
    'destination',
    'target id',
    'target',
    'to',
    'to id',
    'dst',
    'dest',
    'dest id',
    'end',
  ],
  type: [
    'relationship type',
    'relation type',
    'relationship',
    'relation',
    'edge type',
    'type',
    'kind',
    'rel type',
  ],
  id: ['relationship id', 'relation id', 'edge id', 'rel id', 'id'],
};

const EDGE_SYNONYMS: Synonyms = {
  ...RELATIONSHIP_SYNONYMS,
  sourceType: ['source type', 'from type', 'src type', 'origin type'],
  destinationType: ['destination type', 'target type', 'to type', 'dst type', 'dest type'],
  sourceName: ['source name', 'from name', 'src name', 'origin name'],
  destinationName: ['destination name', 'target name', 'to name', 'dst name', 'dest name'],
};

/** Picks, in field order, the first unused column whose key is the earliest synonym. */
function pick(
  fields: readonly string[],
  synonyms: Synonyms,
  headers: readonly string[],
): Record<string, ColumnIndex> {
  const keys = headers.map(headerKey);
  const used = new Set<number>();
  const out: Record<string, ColumnIndex> = {};
  for (const field of fields) {
    out[field] = null;
    for (const synonym of synonyms[field] ?? []) {
      const index = keys.findIndex((k, i) => k === synonym && !used.has(i));
      if (index >= 0) {
        out[field] = index;
        used.add(index);
        break;
      }
    }
  }
  return out;
}

const idx = (r: Record<string, ColumnIndex>, k: string): ColumnIndex => r[k] ?? null;

/** Suggestions never include attribute columns: those are the user's choice. */
export function suggestEntityMapping(headers: readonly string[]): EntityMapping {
  const r = pick(['id', 'type', 'name', 'description'], ENTITY_SYNONYMS, headers);
  return {
    id: idx(r, 'id'),
    type: idx(r, 'type'),
    name: idx(r, 'name'),
    description: idx(r, 'description'),
    attributes: [],
  };
}

export function suggestRelationshipMapping(headers: readonly string[]): RelationshipMapping {
  const r = pick(['source', 'destination', 'id', 'type'], RELATIONSHIP_SYNONYMS, headers);
  return {
    source: idx(r, 'source'),
    destination: idx(r, 'destination'),
    type: idx(r, 'type'),
    id: idx(r, 'id'),
    attributes: [],
  };
}

export function suggestEdgeMapping(headers: readonly string[]): EdgeMapping {
  const r = pick(
    [
      'source',
      'destination',
      'sourceType',
      'destinationType',
      'sourceName',
      'destinationName',
      'id',
      'type',
    ],
    EDGE_SYNONYMS,
    headers,
  );
  return {
    source: idx(r, 'source'),
    destination: idx(r, 'destination'),
    sourceType: idx(r, 'sourceType'),
    destinationType: idx(r, 'destinationType'),
    sourceName: idx(r, 'sourceName'),
    destinationName: idx(r, 'destinationName'),
    type: idx(r, 'type'),
    id: idx(r, 'id'),
    attributes: [],
  };
}

export const EMPTY_ENTITY_MAPPING: EntityMapping = {
  id: null,
  type: null,
  name: null,
  description: null,
  attributes: [],
};
export const EMPTY_RELATIONSHIP_MAPPING: RelationshipMapping = {
  source: null,
  destination: null,
  type: null,
  id: null,
  attributes: [],
};
export const EMPTY_EDGE_MAPPING: EdgeMapping = {
  source: null,
  destination: null,
  sourceType: null,
  destinationType: null,
  sourceName: null,
  destinationName: null,
  type: null,
  id: null,
  attributes: [],
};
