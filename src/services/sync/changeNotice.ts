/**
 * Wraps repositories so that every successful write tells a listener. The sync controller uses
 * it to update the pending count at once and to push shortly after. The write lists are explicit;
 * a test checks that they cover every method of the repositories, so a method added later cannot
 * go unnoticed.
 */
import type { RepositorySet } from '../repositories';

type Call = (...args: unknown[]) => Promise<{ readonly ok: boolean }>;

export const WRITE_METHODS = {
  worlds: ['createWorld', 'updateWorldMetadata', 'deleteWorld'],
  scenarios: ['createScenario', 'updateScenario', 'deleteScenario'],
  results: ['saveResult'],
  reports: ['saveReport', 'deleteReport'],
  layouts: ['applyLayout', 'resetLayout', 'restorePreviousLayout'],
  provenance: [
    'appendEvent',
    'deleteEvent',
    'addTransaction',
    'updateTransactionReceipt',
    'addVerification',
  ],
} as const satisfies { readonly [K in keyof RepositorySet]: readonly (keyof RepositorySet[K])[] };

export function withChangeNotice(repositories: RepositorySet, changed: () => void): RepositorySet {
  const wrap = <K extends keyof RepositorySet>(key: K): RepositorySet[K] => {
    const inner = repositories[key] as unknown as Record<string, Call>;
    const out: Record<string, Call> = { ...inner };
    for (const name of WRITE_METHODS[key] as readonly string[]) {
      const method = inner[name];
      if (!method) continue;
      out[name] = async (...args) => {
        const result = await method.apply(inner, args);
        if (result.ok) changed();
        return result;
      };
    }
    return out as unknown as RepositorySet[K];
  };
  return {
    worlds: wrap('worlds'),
    scenarios: wrap('scenarios'),
    results: wrap('results'),
    reports: wrap('reports'),
    layouts: wrap('layouts'),
    provenance: wrap('provenance'),
  };
}
