/**
 * Repositories of one user that open the user's database only when it is needed (P17.3).
 *
 * - A read first asks `resolve(false)`, which returns the database only if it already exists. When
 *   it does not, the read is answered by an empty in-memory set. Nothing is created by reading.
 * - A write asks `resolve(true)`, which opens the database and creates it on first use.
 * - Any failure (session ended, storage error) becomes an `unavailable` result. Nothing throws.
 *
 * The method lists are explicit. A test checks that they cover every method of the repositories,
 * so a method added later cannot be left out unnoticed.
 */
import { err, unavailable } from '../../core/result';
import type { RepositorySet } from '../../services/repositories';
import { createInMemoryRepositories } from '../memory/memoryRepositories';
import type { UserDatabase } from './openUserDatabase';

export type ResolveDatabase = (create: boolean) => Promise<UserDatabase | null>;

type Call = (...args: unknown[]) => Promise<unknown>;

function lazy<K extends keyof RepositorySet>(
  key: K,
  reads: readonly (keyof RepositorySet[K])[],
  writes: readonly (keyof RepositorySet[K])[],
  resolve: ResolveDatabase,
  empty: RepositorySet,
): RepositorySet[K] {
  const out: Record<string, Call> = {};
  const add = (name: keyof RepositorySet[K], create: boolean): void => {
    out[name as string] = async (...args) => {
      try {
        const database = await resolve(create);
        const source = database ? database.repositories : empty;
        const target = source[key] as unknown as Record<string, Call>;
        const method = target[name as string];
        if (!method) return err(unavailable());
        return await method.apply(target, args);
      } catch {
        return err(unavailable());
      }
    };
  };
  for (const name of reads) add(name, false);
  for (const name of writes) add(name, true);
  return out as unknown as RepositorySet[K];
}

export function createLazyRepositories(resolve: ResolveDatabase): RepositorySet {
  const empty = createInMemoryRepositories();
  return {
    worlds: lazy(
      'worlds',
      ['getWorld', 'listWorlds'],
      ['createWorld', 'updateWorldMetadata', 'deleteWorld'],
      resolve,
      empty,
    ),
    scenarios: lazy(
      'scenarios',
      ['getScenario', 'listScenarios'],
      ['createScenario', 'updateScenario', 'deleteScenario'],
      resolve,
      empty,
    ),
    layouts: lazy('layouts', ['getLayout'], ['applyLayout', 'resetLayout'], resolve, empty),
    provenance: lazy(
      'provenance',
      ['getEvent', 'listEvents'],
      [
        'appendEvent',
        'deleteEvent',
        'addTransaction',
        'updateTransactionReceipt',
        'addVerification',
      ],
      resolve,
      empty,
    ),
  };
}
