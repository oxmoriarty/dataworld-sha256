/**
 * What a push handler reports to the runner (design 5.2, 5.5). Stage 3 keeps it to four answers:
 * the operation is finished, the cloud could not be reached (try again later), the operation
 * cannot succeed as it stands (shown as `failed`, nothing is lost), or the world it belongs to no
 * longer exists in the cloud (the operations of that world are held, design 5.4).
 * `conflict`: the cloud changed the same record since this device last saw it (design 5.4). The
 * operation is held and the user chooses (`conflicts.ts`). Failure classes (retry, backoff,
 * capacity, auth) are the runner's job (`failure.ts`).
 */
import type { AppError, Result } from '../../core/result';

export type PushOutcome =
  | { readonly status: 'done' }
  | { readonly status: 'retry'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string }
  | { readonly status: 'conflict'; readonly reason: 'revision_mismatch' }
  | { readonly status: 'deleted_in_cloud' };

export const DONE: PushOutcome = { status: 'done' };

/** A fixed, user-safe reason for a failed operation. Never contains server text or user data. */
export function reasonOf(error: AppError): string {
  switch (error.kind) {
    case 'unavailable':
      return 'cloud_unavailable';
    case 'permission_denied':
      return 'permission_denied';
    case 'validation':
      return 'invalid_data';
    case 'integrity':
      return 'data_integrity';
    case 'conflict':
      return error.reason;
    case 'not_found':
      return `not_found_${error.resource}`;
    case 'internal':
      return 'internal';
  }
}

/** The default mapping of a repository error to an outcome. */
export function outcomeOfError(error: AppError): PushOutcome {
  if (error.kind === 'unavailable') return { status: 'retry', reason: reasonOf(error) };
  return { status: 'failed', reason: reasonOf(error) };
}

/** Like `outcomeOfError`, for a call that is finished when it succeeded. */
export function outcomeOf<T>(result: Result<T>): PushOutcome {
  return result.ok ? DONE : outcomeOfError(result.error);
}
