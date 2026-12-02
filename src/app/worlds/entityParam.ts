/** Query parameter that selects an entity when the Explorer opens (links from the report). */
export const ENTITY_PARAM = 'entity';

/** The Explorer address that selects one entity. */
export const explorerEntityHref = (key: string): string =>
  `/app/explorer?${ENTITY_PARAM}=${encodeURIComponent(key)}`;

/**
 * The first `entity` query value that is a key in the world, or null. Unknown keys are ignored.
 * `URLSearchParams` decodes the value, so it matches keys written with `encodeURIComponent`.
 */
export function entityKeyFromSearch(search: string, valid: ReadonlySet<string>): string | null {
  for (const raw of new URLSearchParams(search).getAll(ENTITY_PARAM)) {
    if (valid.has(raw)) return raw;
  }
  return null;
}
