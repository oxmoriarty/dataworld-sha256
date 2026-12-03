/**
 * Proves the contract suite is adapter-neutral: the same assertions run against a second adapter
 * that defers every call by a microtask and exchanges JSON-round-tripped, unfrozen copies, like an
 * asynchronous persisted backend would.
 */
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import type { RepositorySet } from '../../services/repositories';
import { runRepositoryContracts } from './contract';

function roundTrip<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

function deferred<T extends object>(inner: T): T {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(inner)) {
    out[name] = async (...args: unknown[]) => {
      await Promise.resolve();
      const result: unknown = await (fn as (...a: unknown[]) => Promise<unknown>).apply(
        inner,
        args.map(roundTrip),
      );
      await Promise.resolve();
      return roundTrip(result);
    };
  }
  return out as T;
}

function createDeferredSet(): RepositorySet {
  const inner = createInMemoryRepositories();
  return {
    worlds: deferred(inner.worlds),
    scenarios: deferred(inner.scenarios),
    results: deferred(inner.results),
    reports: deferred(inner.reports),
    layouts: deferred(inner.layouts),
    provenance: deferred(inner.provenance),
  };
}

runRepositoryContracts('deferred JSON-copy adapter', createDeferredSet);
