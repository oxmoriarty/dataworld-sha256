/**
 * The cloud-backed services of one signed-in user, beyond the repositories. Present only when the
 * app runs with a cloud backend (every real build); absent only in unit tests that mount without one, and every view that needs it renders
 * its non-cloud behaviour when it is `null`.
 */
import type { WorldRepository } from '../repositories';
import type { StoredFilesChecker } from '../storage/reconciliation';
import type { SourceFileStore } from '../storage/types';
import type { NoticeSource } from './notices';

export interface CloudServices {
  /** The cloud world repository itself (not the overlay the app reads through). */
  readonly worlds: WorldRepository;
  /** Optional original CSV retention (P16.11). */
  readonly sourceFiles: SourceFileStore;
  /** "Check stored files" (P16.11). */
  readonly storedFiles: StoredFilesChecker;
  /** Administrator notices from `app_notices` (P16.13). Read only. */
  readonly notices: NoticeSource;
}
