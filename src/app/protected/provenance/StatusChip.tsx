import { BadgeCheck, CircleCheck, CircleDashed, CircleX, Clock } from 'lucide-react';
import { deriveStatus, statusLabel, type EventStatus } from '../../../core/events';
import type { ProvenanceEvent } from '../../../core/model/types';

const ICONS = {
  local: CircleDashed,
  submitted: Clock,
  confirmed: CircleCheck,
  verified: BadgeCheck,
  failed: CircleX,
} as const satisfies Record<EventStatus, unknown>;

/**
 * The derived status of one record as icon and text, never colour alone (R-8.7 AC6). The text
 * comes from `statusLabel`, the only producer of the verified wording.
 */
export function StatusChip({ event }: { event: ProvenanceEvent }) {
  const derived = deriveStatus(event);
  const Icon = ICONS[derived.status];
  return (
    <span
      data-testid="status-chip"
      data-status={derived.status}
      className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-xs font-medium"
    >
      <Icon aria-hidden="true" size={14} />
      {statusLabel(derived)}
    </span>
  );
}
