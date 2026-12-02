/** Pure view-model for the entity inspector (R-5.1). No React, no I/O. */
import { neighbours, type GraphIndex } from '../../../core/graph';

/** Lists longer than this are collapsed behind "show all" (R-5.1 AC5). */
export const COLLAPSE_LIMIT = 25;

export interface InspectorRelationshipRow {
  readonly relationshipKey: string;
  readonly type: string;
  readonly typeLabel: string;
  /** The entity at the other end. For a self-loop this is the entity itself. */
  readonly otherKey: string;
  readonly otherName: string;
}

export interface InspectorConnectedRow {
  readonly key: string;
  readonly name: string;
  readonly typeLabel: string;
}

export interface InspectorAttribute {
  readonly name: string;
  readonly value: string;
}

export interface InspectorModel {
  readonly key: string;
  readonly name: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly description: string | null;
  readonly attributes: readonly InspectorAttribute[];
  /** Baseline world: every entity is operational. Scenario state arrives with P7. */
  readonly operationalState: 'operational';
  readonly inDegree: number;
  readonly outDegree: number;
  readonly incoming: readonly InspectorRelationshipRow[];
  readonly outgoing: readonly InspectorRelationshipRow[];
  readonly connected: readonly InspectorConnectedRow[];
}

/** Builds the model for one entity, or null when the key is not in the index. */
export function buildInspectorModel(index: GraphIndex, key: string): InspectorModel | null {
  const entity = index.entities.get(key);
  if (!entity) return null;
  const row = (relationshipKey: string, otherKey: string): InspectorRelationshipRow | null => {
    const r = index.relationships.get(relationshipKey);
    if (!r) return null;
    return {
      relationshipKey,
      type: r.type,
      typeLabel: r.typeLabel,
      otherKey,
      otherName: index.entities.get(otherKey)?.name ?? otherKey,
    };
  };
  const rows = (
    list: readonly { key: string }[] | undefined,
    other: (r: { source: string; destination: string }) => string,
  ): InspectorRelationshipRow[] =>
    (list ?? []).flatMap((r) => {
      const full = index.relationships.get(r.key);
      const built = full ? row(r.key, other(full)) : null;
      return built ? [built] : [];
    });
  const incoming = rows(index.in.get(key), (r) => r.source);
  const outgoing = rows(index.out.get(key), (r) => r.destination);
  return {
    key,
    name: entity.name,
    type: entity.type,
    typeLabel: entity.typeLabel,
    description:
      entity.description !== undefined && entity.description !== '' ? entity.description : null,
    // Attribute maps may hold hostile names such as "__proto__": read them as plain data.
    attributes: Object.entries(entity.attributes).map(([name, value]) => ({ name, value })),
    operationalState: 'operational',
    inDegree: incoming.length,
    outDegree: outgoing.length,
    incoming,
    outgoing,
    // The entity itself is not its own neighbour; a self-loop still shows under relationships.
    connected: neighbours(index, key, 'both')
      .filter((k) => k !== key)
      .map((k) => {
        const e = index.entities.get(k);
        return { key: k, name: e?.name ?? k, typeLabel: e?.typeLabel ?? '' };
      }),
  };
}
