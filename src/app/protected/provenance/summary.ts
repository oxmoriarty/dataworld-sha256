/**
 * Counts and recent records for the Dashboard (R-12.1). Pure: every number is a count of the
 * stored events by `deriveStatus`, so the totals equal the stored events (AC2).
 */
import { deriveStatus, type EventStatus } from '../../../core/events';
import type { ProvenanceEvent } from '../../../core/model/types';

export const STATUS_ORDER: readonly EventStatus[] = [
  'local',
  'submitted',
  'confirmed',
  'verified',
  'failed',
];

export const RECENT_COUNT = 5;

export interface ProvenanceSummary {
  readonly total: number;
  readonly byStatus: Readonly<Record<EventStatus, number>>;
  /** Newest first, at most `RECENT_COUNT`. */
  readonly recent: readonly ProvenanceEvent[];
}

export function summarizeProvenance(events: readonly ProvenanceEvent[]): ProvenanceSummary {
  const byStatus: Record<EventStatus, number> = {
    local: 0,
    submitted: 0,
    confirmed: 0,
    verified: 0,
    failed: 0,
  };
  for (const event of events) byStatus[deriveStatus(event).status] += 1;
  const recent = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => b.event.createdAt - a.event.createdAt || b.index - a.index)
    .slice(0, RECENT_COUNT)
    .map((x) => x.event);
  return { total: events.length, byStatus, recent };
}
