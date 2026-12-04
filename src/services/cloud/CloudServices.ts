/**
 * The cloud-backed services of one signed-in user, beyond the repositories. Present only when the
 * app runs with a cloud backend (every real build); absent only in unit tests that mount without one, and every view that needs it renders
 * its non-cloud behaviour when it is `null`.
 */
import type { ProvenanceRepository, WorldRepository } from '../repositories';
import type { StoredFilesChecker } from '../storage/reconciliation';
import type { Result } from '../../core/result';
import type { BackupStore, SourceFileStore, UserFilesCleanup } from '../storage/types';
import type { NoticeSource } from './notices';

export interface CloudServices {
  /** The cloud world repository itself (not the overlay the app reads through). */
  readonly worlds: WorldRepository;
  /**
   * The cloud's own provenance repository (not the device's). "Delete all my data" deletes in the
   * cloud itself, because a deletion queued on the device would not run before the device is cleared.
   */
  readonly provenance: ProvenanceRepository;
  /** Optional original CSV retention (P16.11). */
  readonly sourceFiles: SourceFileStore;
  /** Optional cloud backups (P18.5). */
  readonly backups: BackupStore;
  /** "Check stored files" (P16.11). */
  readonly storedFiles: StoredFilesChecker;
  /** Removal of all the user's stored files and backup rows, for "Delete all my data" (P16.14). */
  readonly userFiles: UserFilesCleanup;
  /** Every world id of the user in any import state, for "Delete all my data". */
  readonly listAllWorldIds: () => Promise<Result<readonly string[]>>;
  /** Administrator notices from `app_notices` (P16.13). Read only. */
  readonly notices: NoticeSource;
}
