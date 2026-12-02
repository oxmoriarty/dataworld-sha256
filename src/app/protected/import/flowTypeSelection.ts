import type { ValidationOutput } from '../../../core/ingest';

/**
 * Distinct relationship types in a validated preview, in first-seen order. The importer has
 * already normalized them with normalizeType, so labels such as "Supplies" and "supplies " are
 * one type. Empty while the preview is blocked.
 */
export function relationshipTypesOf(output: ValidationOutput | null): string[] {
  if (!output) return [];
  return [...new Set(output.relationships.map((r) => r.type))];
}

/**
 * The flow types an import will declare. Every available type is selected unless the user turned
 * it off. Only deselections are stored, so a user's choice survives a mapping change that keeps
 * the type, and a type that newly appears starts selected. Deselected types that are no longer
 * available are ignored, and nothing falls back to "all" when the result is empty.
 */
export function selectedFlowTypes(
  available: readonly string[],
  deselected: ReadonlySet<string>,
): string[] {
  return available.filter((t) => !deselected.has(t));
}

export function toggleDeselected(deselected: ReadonlySet<string>, type: string): Set<string> {
  const next = new Set(deselected);
  if (!next.delete(type)) next.add(type);
  return next;
}
