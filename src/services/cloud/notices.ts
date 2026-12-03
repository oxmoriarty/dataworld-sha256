/**
 * Administrator notices (R-14.7 AC8, design 5.10 step 5). The project administrator writes a row of
 * `app_notices` in the dashboard (for example when storage is nearly full); the app only reads it.
 * The app does not measure usage and has no way to write a notice.
 */
import type { Result } from '../../core/result';

export type NoticeSeverity = 'info' | 'warning';

export interface AppNotice {
  readonly id: string;
  /** Plain text, 1 to 1,000 characters. Shown as text, never as markup. */
  readonly message: string;
  readonly severity: NoticeSeverity;
  readonly createdAt: number;
}

export interface NoticeSource {
  /** The active notices, newest first. */
  list(): Promise<Result<readonly AppNotice[]>>;
}
