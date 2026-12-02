/**
 * Flow types a scenario starts from: the world's declared flow types that exist as relationship
 * types. When none of them exist, every relationship type is used so a run follows the graph.
 *
 * The bundled sample declares `flowTypes: ['goods']` while its relationships use other types, so
 * it always takes the fallback. That declaration is wrong, and consumers that need the types a run
 * used should read them from the run, not from `world.flowTypes`.
 */
export function defaultFlowTypes(
  declared: readonly string[],
  relationshipTypes: readonly string[],
): string[] {
  const present = declared.filter((t) => relationshipTypes.includes(t));
  return present.length > 0 ? present : [...relationshipTypes];
}
