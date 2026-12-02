/**
 * Labels of the relationship types that do not carry propagation in a run, sorted by type key,
 * so every view that shows a result lists the same excluded types (R-6.7 statement e).
 */
export function excludedTypeLabels(
  relationships: readonly { readonly type: string; readonly typeLabel: string }[],
  flowTypes: readonly string[],
): string[] {
  const labels = new Map<string, string>();
  for (const r of relationships) if (!labels.has(r.type)) labels.set(r.type, r.typeLabel);
  return [...labels]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .filter(([type]) => !flowTypes.includes(type))
    .map(([, typeLabel]) => typeLabel);
}
