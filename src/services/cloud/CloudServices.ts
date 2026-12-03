/**
 * The cloud-backed services of one signed-in user, beyond the repositories. Present only when the
 * app runs with cloud worlds switched on; absent otherwise, and every view that needs it renders
 * its non-cloud behaviour when it is `null`.
 */
import type { WorldRepository } from '../repositories';
import type { StoredFilesChecker } from '../storage/reconciliation';
import type { SourceFileStore } from '../storage/types';

export interface CloudServices {
  /** The cloud world repository itself (not the overlay the app reads through). */
  readonly worlds: WorldRepository;
  /** Optional original CSV retention (P16.11). */
  readonly sourceFiles: SourceFileStore;
  /** "Check stored files" (P16.11). */
  readonly storedFiles: StoredFilesChecker;
}
