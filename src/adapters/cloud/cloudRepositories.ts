/**
 * The cloud repositories of one signed-in user (skeleton P16.6; worlds: upload P16.7, read P16.8).
 *
 * NOT wired into the app: the app keeps its local and in-memory repositories until later tasks
 * (P16.7 onward). Callers inject a `CloudClient`, so tests use `src/testing/fakeSupabase.ts` and the
 * real client is passed as `{ from: (t) => sdk.from(t) }`. The owner is bound here; no method takes a
 * user id, and every row read must carry this user's id.
 */
import type { RepositorySet } from '../../services/repositories';
import { createCtx, type CloudRepositoryOptions } from './cloudSupport';
import { createLayoutRepository } from './cloudLayoutRepository';
import { createProvenanceRepository } from './cloudProvenanceRepository';
import { createScenarioRepository } from './cloudScenarioRepository';
import { createWorldRepository, type CloudWorldRepository } from './cloudWorldRepository';

export type { CloudRepositoryOptions } from './cloudSupport';

export type CloudRepositorySet = RepositorySet & { readonly worlds: CloudWorldRepository };

export function createCloudRepositories(options: CloudRepositoryOptions): CloudRepositorySet {
  const ctx = createCtx(options);
  return {
    worlds: createWorldRepository(ctx),
    scenarios: createScenarioRepository(ctx),
    layouts: createLayoutRepository(ctx),
    provenance: createProvenanceRepository(ctx),
  };
}
