/**
 * Flow types a scenario starts from (R-3.4). A world that declares none uses every relationship
 * type ("Default: all types are flow"). A world that declares some starts from the declared types
 * that exist as relationship types, and never from undeclared ones. When none exist the result is
 * empty, so the run propagates nothing until the user opts in by ticking types.
 */
export function defaultFlowTypes(
  declared: readonly string[],
  relationshipTypes: readonly string[],
): string[] {
  if (declared.length === 0) return [...relationshipTypes];
  return declared.filter((t) => relationshipTypes.includes(t));
}

export interface FlowTypeMismatch {
  /** Declared flow types that no relationship uses. */
  readonly unmatchedDeclared: string[];
  /** Relationship types that are not among the starting flow types. */
  readonly notFlow: string[];
}

/** Describes the gap between a world's declared flow types and its relationship types. */
export function flowTypeMismatch(
  declared: readonly string[],
  relationshipTypes: readonly string[],
): FlowTypeMismatch {
  const start = defaultFlowTypes(declared, relationshipTypes);
  return {
    unmatchedDeclared: declared.filter((t) => !relationshipTypes.includes(t)),
    notFlow: relationshipTypes.filter((t) => !start.includes(t)),
  };
}
