/**
 * Entity search (R-4.5). Pure, no React, no DOM. Matches the query, case-insensitively, as a
 * substring of the entity name, key, type or type label. Results are ordered by match rank
 * (exact, then prefix, then name or key substring, then type substring), then name, then key, so
 * the order is deterministic. The list is capped, and the total number of matches is reported.
 */
import { compareKeys } from '../../core/graph';

export const DEFAULT_SEARCH_LIMIT = 50;

export interface SearchableEntity {
  readonly key: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly name: string;
}

export interface SearchResult {
  readonly key: string;
  readonly name: string;
  readonly type: string;
  readonly typeLabel: string;
}

export interface SearchOutcome {
  readonly results: readonly SearchResult[];
  /** Number of matching entities before the cap is applied. */
  readonly total: number;
}

const RANK_EXACT = 0;
const RANK_PREFIX = 1;
const RANK_NAME_OR_KEY = 2;
const RANK_TYPE = 3;

function rankOf(e: SearchableEntity, q: string): number {
  const name = e.name.toLowerCase();
  const key = e.key.toLowerCase();
  if (name === q || key === q) return RANK_EXACT;
  if (name.startsWith(q) || key.startsWith(q)) return RANK_PREFIX;
  if (name.includes(q) || key.includes(q)) return RANK_NAME_OR_KEY;
  if (e.type.toLowerCase().includes(q) || e.typeLabel.toLowerCase().includes(q)) return RANK_TYPE;
  return -1;
}

export function searchEntities(
  entities: readonly SearchableEntity[],
  query: string,
  limit: number = DEFAULT_SEARCH_LIMIT,
): SearchOutcome {
  const q = query.trim().toLowerCase();
  if (q === '') return { results: [], total: 0 };
  const hits: { e: SearchableEntity; rank: number }[] = [];
  for (const e of entities) {
    const rank = rankOf(e, q);
    if (rank >= 0) hits.push({ e, rank });
  }
  hits.sort(
    (a, b) => a.rank - b.rank || compareKeys(a.e.name, b.e.name) || compareKeys(a.e.key, b.e.key),
  );
  return {
    total: hits.length,
    results: hits.slice(0, Math.max(0, limit)).map(({ e }) => ({
      key: e.key,
      name: e.name,
      type: e.type,
      typeLabel: e.typeLabel,
    })),
  };
}
