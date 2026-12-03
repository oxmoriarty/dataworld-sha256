import type { AppError } from '../../core/result';
import type { ProvenanceStorage } from '../../state';

/** Where a saved scenario, result or report lives, in the words the user sees. */
export const SAVED_WHERE: Record<ProvenanceStorage, string> = {
  cloud: 'Saved to your account.',
  'device-sync': 'Saved on this device, will sync to your account.',
  device: 'Saved on this device.',
  session: 'Saved for this session only. Signing out or reloading removes it.',
};

/** A fixed message for a failed save. It never repeats a value from the error. */
export function saveFailureMessage(error: AppError, subject: 'scenario' | 'report'): string {
  switch (error.kind) {
    case 'not_found':
      return `This world is not saved to your account, so it cannot hold a ${subject}. Save a copy of the sample to your account first.`;
    case 'validation':
      return `The ${subject} could not be saved because its data is not valid.`;
    case 'conflict':
      return `The ${subject} could not be saved because it conflicts with stored data.`;
    case 'unavailable':
      return `The ${subject} could not be saved because storage is unavailable. Try again.`;
    default:
      return `The ${subject} could not be saved.`;
  }
}

/** Warning for saved results that could not be read on load (owner decision 16.11). The record is never shown. */
export function unreadableResultsText(count: number): string {
  return count === 1
    ? '1 saved result could not be read.'
    : `${String(count)} saved results could not be read.`;
}

/** Warning for saved reports that could not be read on load (owner decision 16.11). The record is never shown. */
export function unreadableReportsText(count: number): string {
  return count === 1
    ? '1 saved report could not be read.'
    : `${String(count)} saved reports could not be read.`;
}
