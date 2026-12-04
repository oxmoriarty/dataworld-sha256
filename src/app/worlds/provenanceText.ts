/**
 * Wording shared by the views that show provenance records (Dashboard, inspector, Provenance).
 * It lives outside `app/protected` so the bundler can share it between lazy routes.
 */
import type { EventType } from '../../core/events';

export const TYPE_LABEL: Readonly<Record<EventType, string>> = {
  scenario_report: 'Scenario report',
  entity_state_change: 'Entity state change',
  dataset_snapshot: 'Dataset snapshot',
};

/** Warning for records that failed the hash check on load (owner decision 16.6). They are not shown. */
export function failedRecordsText(count: number): string {
  return count === 1
    ? '1 record failed its integrity check.'
    : `${String(count)} records failed their integrity check.`;
}
