import { validation, type ValidationError, type ValidationIssue } from '../result/errors';
import { err, ok, type Result } from '../result/result';
import type { Entity, Relationship } from '../model/types';
import { compareKeys, type GraphIndex, type GraphWarning } from './graphIndex';

export interface GraphInput {
  readonly entities: readonly Entity[];
  readonly relationships: readonly Relationship[];
}

export interface BuiltGraph<W extends GraphInput> {
  readonly world: W;
  readonly index: GraphIndex;
  readonly warnings: readonly GraphWarning[];
}

/**
 * Builds the index and checks integrity. Errors (collected, fixed codes, no values echoed):
 * duplicate entity key, duplicate relationship key, unknown source or destination.
 * Warnings (data kept as is): self-loop, duplicate relationship (same source, destination, type),
 * isolated entity. Output does not depend on input order. Iterative, no recursion.
 */
export function buildGraph<W extends GraphInput>(world: W): Result<BuiltGraph<W>, ValidationError> {
  const issues: ValidationIssue[] = [];
  const entities = new Map<string, Entity>();
  world.entities.forEach((e, idx) => {
    if (entities.has(e.key))
      issues.push({ field: `entities[${String(idx)}].key`, issue: 'duplicate' });
    else entities.set(e.key, e);
  });

  const relationships = new Map<string, Relationship>();
  world.relationships.forEach((r, idx) => {
    const at = `relationships[${String(idx)}]`;
    if (relationships.has(r.key)) issues.push({ field: `${at}.key`, issue: 'duplicate' });
    else relationships.set(r.key, r);
    if (!entities.has(r.source)) issues.push({ field: `${at}.source`, issue: 'unknown_entity' });
    if (!entities.has(r.destination)) {
      issues.push({ field: `${at}.destination`, issue: 'unknown_entity' });
    }
  });
  if (issues.length > 0) return err(validation(issues));

  const entityKeys = [...entities.keys()].sort(compareKeys);
  const relationshipKeys = [...relationships.keys()].sort(compareKeys);
  const sortedEntities = new Map<string, Entity>();
  const out = new Map<string, Relationship[]>();
  const inn = new Map<string, Relationship[]>();
  for (const k of entityKeys) {
    const e = entities.get(k);
    if (e) sortedEntities.set(k, e);
    out.set(k, []);
    inn.set(k, []);
  }
  const sortedRelationships = new Map<string, Relationship>();
  const selfLoops: string[] = [];
  const triples = new Map<string, string[]>();
  for (const k of relationshipKeys) {
    const r = relationships.get(k);
    if (!r) continue;
    sortedRelationships.set(k, r);
    out.get(r.source)?.push(r);
    inn.get(r.destination)?.push(r);
    if (r.source === r.destination) selfLoops.push(k);
    const t = JSON.stringify([r.source, r.destination, r.type]);
    const group = triples.get(t);
    if (group) group.push(k);
    else triples.set(t, [k]);
  }

  const warnings: GraphWarning[] = [];
  if (selfLoops.length > 0) warnings.push({ code: 'self_loop', keys: selfLoops });
  const dupGroups = [...triples.values()].filter((g) => g.length > 1);
  dupGroups.sort((a, b) => compareKeys(a[0] ?? '', b[0] ?? ''));
  for (const keys of dupGroups) warnings.push({ code: 'duplicate_relationship', keys });
  const isolated = entityKeys.filter(
    (k) => (out.get(k)?.length ?? 0) === 0 && (inn.get(k)?.length ?? 0) === 0,
  );
  if (isolated.length > 0) warnings.push({ code: 'isolated_entity', keys: isolated });

  const index: GraphIndex = {
    entityKeys,
    relationshipKeys,
    entities: sortedEntities,
    relationships: sortedRelationships,
    out,
    in: inn,
  };
  return ok({ world, index, warnings });
}
