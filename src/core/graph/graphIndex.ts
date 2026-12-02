/** Read-only adjacency index over a world (design 7). Map-based so hostile keys are plain data. */
import type { Entity, Relationship } from '../model/types';

export type GraphWarningCode = 'self_loop' | 'duplicate_relationship' | 'isolated_entity';

/** Warnings never drop or repair data. `keys` lists the entity or relationship keys involved, sorted. */
export interface GraphWarning {
  readonly code: GraphWarningCode;
  readonly keys: readonly string[];
}

export interface GraphIndex {
  /** Entity keys in UTF-16 code-unit order. */
  readonly entityKeys: readonly string[];
  /** Relationship keys in UTF-16 code-unit order. */
  readonly relationshipKeys: readonly string[];
  readonly entities: ReadonlyMap<string, Entity>;
  readonly relationships: ReadonlyMap<string, Relationship>;
  /** Outgoing relationships per entity key, sorted by relationship key. A self-loop is in both lists. */
  readonly out: ReadonlyMap<string, readonly Relationship[]>;
  readonly in: ReadonlyMap<string, readonly Relationship[]>;
}

export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
