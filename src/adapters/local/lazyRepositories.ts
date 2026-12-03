/**
 * Repositories of one user that open the user's database only when it is needed (P17.3).
 *
 * - A read first asks `resolve(false)`, which returns the database only if it already exists. When
 *   it does not, the read is answered by an empty in-memory set. Nothing is created by reading.
 * - A write asks `resolve(true)`, which opens the database and creates it on first use.
 * - Any failure (session ended, storage error) becomes an `unavailable` result. Nothing throws.
 *
 * - After `disposeLazyRepositories`, writes fail as `unavailable` and reads answer empty. Neither
 *   opens nor creates a database, so a save queued before the bundle was destroyed cannot bring
 *   back a database that was cleared.
 *
 * The method lists are explicit. A test checks that they cover every method of the repositories,
 * so a method added later cannot be left out unnoticed.
 */
import { err, unavailable } from '../../core/result';
import type { RepositorySet } from '../../services/repositories';
import { createInMemoryRepositories } from '../memory/memoryRepositories';
import type { UserDatabase } from './openUserDatabase';

export type ResolveDatabase = (create: boolean) => Promise<UserDatabase | null>;

/** Set by `disposeLazyRepositories`. Read by every call of the repositories it belongs to. */
interface Lifecycle {
  disposed: boolean;
}
const lifecycles = new WeakMap<RepositorySet, Lifecycle>();

/** Makes the repositories refuse writes and answer reads empty, without touching any database. */
export function disposeLazyRepositories(repositories: RepositorySet): void {
  const lifecycle = lifecycles.get(repositories);
  if (lifecycle) lifecycle.disposed = true;
}

type Call = (...args: unknown[]) => Promise<unknown>;

function lazy<K extends keyof RepositorySet>(
  key: K,
  reads: readonly (keyof RepositorySet[K])[],
  writes: readonly (keyof RepositorySet[K])[],
  resolve: ResolveDatabase,
  empty: RepositorySet,
  lifecycle: Lifecycle,
): RepositorySet[K] {
  const out: Record<string, Call> = {};
  const add = (name: keyof RepositorySet[K], create: boolean): void => {
    out[name as string] = async (...args) => {
      try {
        if (lifecycle.disposed && create) return err(unavailable());
        const database = lifecycle.disposed ? null : await resolve(create);
        // A destroyed bundle must not write, even if the database was resolved before disposal.
        if (lifecycle.disposed && create) return err(unavailable());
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
  const lifecycle: Lifecycle = { disposed: false };
  const set: RepositorySet = {
    worlds: lazy(
      'worlds',
      ['getWorld', 'listWorlds'],
      ['createWorld', 'updateWorldMetadata', 'deleteWorld'],
      resolve,
      empty,
      lifecycle,
    ),
    scenarios: lazy(
      'scenarios',
      ['getScenario', 'listScenarios'],
      ['createScenario', 'updateScenario', 'deleteScenario'],
      resolve,
      empty,
      lifecycle,
    ),
    results: lazy(
      'results',
      ['getResult', 'listResults'],
      ['saveResult'],
      resolve,
      empty,
      lifecycle,
    ),
    reports: lazy(
      'reports',
      ['getReport', 'listReports'],
      ['saveReport', 'deleteReport'],
      resolve,
      empty,
      lifecycle,
    ),
    layouts: lazy(
      'layouts',
      ['getLayout'],
      ['applyLayout', 'resetLayout', 'restorePreviousLayout'],
      resolve,
      empty,
      lifecycle,
    ),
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
      lifecycle,
    ),
  };
  lifecycles.set(set, lifecycle);
  return set;
}
