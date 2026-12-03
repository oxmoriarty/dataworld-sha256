/**
 * Fixed wording for file storage outcomes. No server text is shown. A limit is named as a
 * technical safeguard or a platform limit, never as a "quota" or an "allowance" (R-14.5 AC3).
 */
import { capacityMessage } from '../capacity/capacityMessage';
import type { FileFailure, RetainResult } from './types';

/** Why a file call failed, in one sentence. */
export function describeFileFailure(failure: FileFailure): string {
  if (failure.capacity) return capacityMessage({ kind: failure.capacityKind ?? 'space' }).text;
  if (failure.tooLarge) {
    return 'The file is larger than the 10 MB technical safeguard for kept CSV files.';
  }
  switch (failure.error.kind) {
    case 'validation':
      return 'The file cannot be kept as it is (empty, too large, or its name is not valid).';
    case 'permission_denied':
      return 'You are not signed in, or the cloud refused the request.';
    case 'not_found':
      return 'The world was not found in your account, so the file was not kept.';
    case 'unavailable':
      return 'The cloud could not be reached.';
    default:
      return 'The file could not be kept.';
  }
}

/** One line per retained file. The world itself is not affected by any of these outcomes. */
export function describeRetainResult(result: RetainResult): string {
  const name = result.name === '' ? 'A file' : result.name;
  switch (result.status) {
    case 'stored':
      return `${name}: a copy is kept in your account.`;
    case 'duplicate':
      return `${name}: the same file is already kept for this world, so nothing was added.`;
    case 'in_progress':
      return `${name}: an earlier copy of this file was not finished. Run Check stored files in Account, then try again.`;
    case 'unmarked':
      return `${name}: uploaded, but the record was not finished. Run Check stored files in Account to complete it.`;
    case 'failed':
      return `${name}: not kept. ${describeFileFailure(result.failure)}`;
  }
}
