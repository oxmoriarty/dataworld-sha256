/**
 * The inspector's provenance section (R-5.1 AC6): the user's records whose entity key matches, with
 * derived status, read from the repository (the device copy offline). Text only, never HTML.
 */
import type { ProvenanceEvent } from '../../../core/model/types';
import { Link } from '../../router/Link';
import { TYPE_LABEL, failedRecordsText } from '../../worlds/provenanceText';
import { StatusChip } from '../../worlds/StatusChip';
import type { WorldProvenance } from '../../worlds/useWorldProvenance';

function formatTime(seconds: number): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function entityRecords(
  events: readonly ProvenanceEvent[],
  entityKey: string,
): ProvenanceEvent[] {
  return events.filter((e) => e.entityKey === entityKey).sort((a, b) => b.createdAt - a.createdAt);
}

export function EntityRecords({
  provenance,
  entityKey,
}: {
  provenance: WorldProvenance;
  entityKey: string;
}) {
  if (provenance.status === 'loading') return <p role="status">Loading records</p>;
  if (provenance.status === 'error') {
    return <p role="alert">Could not load the provenance records.</p>;
  }
  const records = entityRecords(provenance.events, entityKey);
  return (
    <div className="space-y-2" data-testid="inspector-provenance">
      {provenance.failedCount > 0 && (
        <p role="alert">{failedRecordsText(provenance.failedCount)}</p>
      )}
      {records.length === 0 ? (
        <p className="text-sm text-fg-muted">No provenance records for this entity.</p>
      ) : (
        <ul className="space-y-1">
          {records.map((event) => (
            <li
              key={event.id}
              className="flex flex-wrap items-center gap-2 text-sm"
              data-testid="inspector-record"
            >
              <StatusChip event={event} />
              <span>{TYPE_LABEL[event.type]}</span>
              <span className="text-fg-muted">{formatTime(event.createdAt)}</span>
              <Link to={`/app/provenance#event-${event.id}`} className="underline">
                Open record
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
