import { expect } from 'vitest';
import { viemKeccak256 } from '../adapters/chain/keccak';
import { computeDatasetHash } from '../core/events';
import { createAttributes } from '../core/model/serialize';
import type { NewWorld, World } from '../core/model/types';
import type { AppError, Result } from '../core/result';
import { makeWorld } from './repository-contract';

// Shared by the cloud world upload and read tests.
export const W1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const W2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

export function value<T, E = AppError>(r: Result<T, E>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}
export function error<T>(r: Result<T>): AppError {
  if (r.ok) throw new Error('expected an error');
  return r.error;
}

/** A path-shaped world with `n` entities and `n - 1 + extra` relationships. */
export function bigWorld(n: number, extra = 0, id = W1): NewWorld {
  const k = (i: number): string => `e${String(i).padStart(6, '0')}`;
  const entities = Array.from({ length: n }, (_, i) => ({
    key: k(i),
    type: 't',
    typeLabel: 'T',
    name: `n${String(i)}`,
    attributes: createAttributes([['i', String(i)]]),
  }));
  const relationships = Array.from({ length: n - 1 + extra }, (_, i) => ({
    key: `r${String(i).padStart(6, '0')}`,
    type: 'l',
    typeLabel: 'L',
    source: k(i % n),
    destination: k((i + 1) % n),
    attributes: createAttributes([]),
  }));
  return { ...makeWorld(), id, entities, relationships };
}

/** The world a caller gets back, as the input says it should look (server fields aside). */
export function expectSameWorld(got: World, input: NewWorld): void {
  const byKey = <T extends { key: string }>(l: readonly T[]): T[] =>
    [...l].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  expect(got.entities).toEqual(byKey(input.entities));
  expect(got.relationships).toEqual(byKey(input.relationships));
  expect(got).toMatchObject({
    id: input.id,
    name: input.name,
    sourceLabel: input.sourceLabel,
    flowTypes: input.flowTypes,
    revision: 1,
    datasetHash: value(computeDatasetHash(input, viemKeccak256)),
  });
}

/** The insert rows of a world, for seeding the fake directly. */
export function fromInput(w: NewWorld) {
  return {
    entities: w.entities.map((e) => ({
      world_id: w.id,
      key: e.key,
      type: e.type,
      type_label: e.typeLabel,
      name: e.name,
      description: null,
      attributes: { ...e.attributes },
    })),
  };
}
