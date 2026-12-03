import { ACCOUNT_UNAFFECTED } from '../../services/storage/deletionWording';
import { capacityActions, type ProtectedStores } from '../../state';

/**
 * The text for a deletion that failed. A cloud call the platform refused as full or restricted
 * has already been reported to the capacity store by the cloud client's error hook (a failed call
 * is classified there, whatever its error kind here). If the store holds a block, the refusal is
 * marked as a refused deletion and the text names the administrator, as the world deletion does.
 */
export function failedDeletionText(stores: ProtectedStores, what: string): string {
  const blocked = stores.capacity.getState().blocked;
  if (blocked) {
    capacityActions.report(stores.capacity, blocked.kind, { deletion: true });
    return blocked.kind === 'space'
      ? `${what} was not deleted because the cloud storage is full. The project administrator has to free space. ${ACCOUNT_UNAFFECTED}`
      : `${what} was not deleted because the cloud service is restricted. The project administrator has to resolve it. ${ACCOUNT_UNAFFECTED}`;
  }
  return `${what} was not deleted. Nothing was changed. Try again. ${ACCOUNT_UNAFFECTED}`;
}
