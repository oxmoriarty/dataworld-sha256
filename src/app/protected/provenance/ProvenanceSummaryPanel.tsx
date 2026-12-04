/**
 * The Dashboard's provenance summary (R-12.1, R-12.1 AC2 and AC4): counts by derived status and
 * the five most recent records with links. Statuses come from `deriveStatus` and `statusLabel`.
 * An empty state never implies anything was anchored.
 */
import type { World } from '../../../core/model/types';
import type { ProvenanceRepository } from '../../../services/repositories';
import { Link } from '../../router/Link';
import { TYPE_LABEL, failedRecordsText } from '../../worlds/provenanceText';
import { StatusChip } from '../../worlds/StatusChip';
import { STATUS_ORDER, summarizeProvenance } from './summary';
import { useWorldProvenance } from '../../worlds/useWorldProvenance';
import { statusLabel } from '../../../core/events';

function formatTime(seconds: number): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function ProvenanceSummaryPanel({
  repository,
  worldId,
  walletConnected,
}: {
  repository: Pick<ProvenanceRepository, 'listEvents'>;
  worldId: World['id'];
  walletConnected: boolean;
}) {
  const loaded = useWorldProvenance(repository, worldId);
  if (loaded.status === 'loading') return <p role="status">Loading records</p>;
  if (loaded.status === 'error') {
    return <p role="alert">Could not load the provenance records of this world.</p>;
  }
  const summary = summarizeProvenance(loaded.events);
  return (
    <div className="space-y-3" data-testid="dash-prov">
      {loaded.failedCount > 0 && (
        <p role="alert" data-testid="dash-prov-failed">
          {failedRecordsText(loaded.failedCount)}
        </p>
      )}
      {summary.total === 0 ? (
        <div className="space-y-1" data-testid="dash-prov-empty">
          <p>No provenance records yet. Nothing has been recorded or anchored for this world.</p>
          {!walletConnected && (
            <p>Records can be created now. Submitting to Base Sepolia needs a connected wallet.</p>
          )}
        </div>
      ) : (
        <>
          <p data-testid="dash-prov-total">
            {summary.total} {summary.total === 1 ? 'record' : 'records'}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="dash-prov-counts">
            {STATUS_ORDER.map((status) => (
              <li key={status} data-status={status}>
                {statusLabel({ status })}: {summary.byStatus[status]}
              </li>
            ))}
          </ul>
          <div className="space-y-1">
            <h4 className="font-medium">Most recent</h4>
            <ul className="space-y-1" data-testid="dash-prov-recent">
              {summary.recent.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusChip event={event} />
                  <span>{TYPE_LABEL[event.type]}</span>
                  <span className="text-fg-muted">{formatTime(event.createdAt)}</span>
                  <Link to={`/app/provenance#event-${event.id}`} className="underline">
                    Open record
                    <span className="sr-only"> {TYPE_LABEL[event.type]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      <p>
        <Link to="/app/provenance" className="underline">
          Go to Provenance
        </Link>
      </p>
    </div>
  );
}
