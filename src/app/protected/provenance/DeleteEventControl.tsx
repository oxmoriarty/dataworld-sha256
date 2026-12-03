import type { ProvenanceEvent } from '../../../core/model/types';
import { ACCOUNT_UNAFFECTED, DELETE_EVENT_TEXT } from '../../../services/storage/deletionWording';
import { provenanceActions, useProtectedStores } from '../../../state';
import { ConfirmDelete } from '../../worlds/ConfirmDelete';
import { failedDeletionText } from '../../worlds/deletionFailure';

/**
 * Deletes one saved provenance record with its transactions and checks (R-19.6 AC1). The
 * confirmation carries the on-chain notice: an anchor on Base Sepolia stays (R-19.6 AC4, R-8.9 AC6).
 */
export function DeleteEventControl({ event }: { event: ProvenanceEvent }) {
  const stores = useProtectedStores();
  const subject = `provenance record ${event.eventHash.slice(0, 10)}`;
  return (
    <div className="space-y-1" data-testid="delete-event">
      <ConfirmDelete
        subject={subject}
        text={DELETE_EVENT_TEXT}
        onConfirm={async () => {
          const out = await stores.repositories.provenance.deleteEvent(event.id);
          if (!out.ok && out.error.kind !== 'not_found') {
            return failedDeletionText(stores, 'The record');
          }
          provenanceActions.setEvents(
            stores.provenance,
            stores.provenance.getState().events.filter((e) => e.id !== event.id),
          );
          return null;
        }}
      />
      <p className="text-sm text-fg-muted">
        Deleting a record does not remove an anchor from the chain. {ACCOUNT_UNAFFECTED}
      </p>
    </div>
  );
}
