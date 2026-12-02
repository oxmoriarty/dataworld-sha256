/**
 * Builds a world from validated import tables and stores it through a `WorldRepository`. The
 * world is built by `buildWorld` (validation, graph integrity, model validation) and only then
 * handed to the repository, so nothing is stored when the build fails. `revision` and
 * `createdAt` are assigned by the repository (see `WorldRepository.createWorld`).
 */
import {
  buildWorld,
  type BuildWorldFailure,
  type BuildWorldInput,
  type BuiltWorld,
  type WorldMetadata,
} from '../../core/ingest';
import type { NewWorld, World } from '../../core/model/types';
import { err, ok, unavailable, type AppError, type Result } from '../../core/result';
import type { WorldRepository } from '../repositories';

/** Metadata the caller supplies; the repository assigns the rest. */
export type ImportMetadata = Omit<WorldMetadata, 'createdAt' | 'revision'>;

export type ImportRequest =
  Extract<BuildWorldInput, { mode: 'A' }> | Extract<BuildWorldInput, { mode: 'B' }> extends infer R
  ? R extends BuildWorldInput
    ? Omit<R, 'metadata'> & { readonly metadata: ImportMetadata }
    : never
  : never;

export type CommitFailure =
  | { readonly kind: 'build'; readonly failure: BuildWorldFailure }
  | { readonly kind: 'repository'; readonly error: AppError };

export interface CommittedImport {
  /** The world as stored by the repository. */
  readonly world: World;
  /** Counts, issues and summary of the build. */
  readonly built: BuiltWorld;
}

export function buildImportWorld(request: ImportRequest): ReturnType<typeof buildWorld> {
  return buildWorld({ ...request, metadata: { ...request.metadata, createdAt: 0, revision: 1 } });
}

export async function commitImport(
  repository: WorldRepository,
  request: ImportRequest,
): Promise<Result<CommittedImport, CommitFailure>> {
  const built = buildImportWorld(request);
  if (!built.ok) return err({ kind: 'build', failure: built.error });
  const draft: Partial<World> = { ...built.value.world };
  Reflect.deleteProperty(draft, 'revision');
  Reflect.deleteProperty(draft, 'createdAt');
  let stored: Result<World>;
  try {
    stored = await repository.createWorld(draft as NewWorld);
  } catch {
    return err({ kind: 'repository', error: unavailable() });
  }
  if (!stored.ok) return err({ kind: 'repository', error: stored.error });
  return ok({ world: stored.value, built: built.value });
}
