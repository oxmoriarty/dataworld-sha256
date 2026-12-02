/**
 * Limitations text shared by the Scenario Lab UI and reports (R-6.7, design section 7).
 * This module is the only place where limitation wording lives. The R-1.4 forbidden-term scan
 * allowlists it, but the text is kept free of those terms anyway.
 */

/** R-6.7 (a). */
export const LIMITATION_CONNECTIVITY_ONLY = 'Results reflect network connectivity only.';
/** R-6.7 (b). */
export const LIMITATION_NO_OPERATIONAL_DATA =
  'No inventory, capacity, lead time, demand, or financial data is modelled.';
/** R-6.7 (c). */
export const LIMITATION_OFFLINE_OUTGOING =
  'All outgoing relationships of an offline entity are treated as unavailable.';
/** R-6.7 (d). */
export const LIMITATION_AFFECTED_MEANING =
  'Affected means reachable downstream; it does not mean production or deliveries will stop.';
/** R-6.7 (f). */
export const LIMITATION_SYNTHETIC = 'This dataset is synthetic.';

/** R-6.4 AC3. Shown with alternatives findings. */
export const ALTERNATIVES_STRUCTURAL_STATEMENT =
  'These are structural findings from the graph. The graph does not encode capacity, lead time, qualification, or interchangeability.';

/**
 * R-6.7 (e). The model only filters propagation by relationship type (the flow types), so the
 * excluded types are relationship types; entity types are never excluded. Returns null when
 * nothing is excluded, because the statement is conditional ("any ... types excluded").
 * Duplicates are dropped and the list is sorted by code unit for deterministic output.
 */
export function excludedTypesStatement(excludedTypes: readonly string[]): string | null {
  const unique = [...new Set(excludedTypes)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (unique.length === 0) return null;
  return `Relationship types excluded from propagation: ${unique.join(', ')}.`;
}

/** R-6.7 (f). Returns the statement for a synthetic dataset, otherwise null. */
export function syntheticStatement(isSynthetic: boolean): string | null {
  return isSynthetic ? LIMITATION_SYNTHETIC : null;
}

export interface LimitationsInput {
  /** Relationship types (display labels or keys) not in the selected flow types. */
  readonly excludedTypes: readonly string[];
  readonly isSynthetic: boolean;
}

/** Ordered statements (a) to (f), omitting (e) and (f) when they do not apply. */
export function buildLimitations(input: LimitationsInput): readonly string[] {
  const optional = [
    excludedTypesStatement(input.excludedTypes),
    syntheticStatement(input.isSynthetic),
  ].filter((s): s is string => s !== null);
  return [
    LIMITATION_CONNECTIVITY_ONLY,
    LIMITATION_NO_OPERATIONAL_DATA,
    LIMITATION_OFFLINE_OUTGOING,
    LIMITATION_AFFECTED_MEANING,
    ...optional,
  ];
}
