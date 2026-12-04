import { useMemo } from 'react';
import type { AnchorDeps } from '../../../services/provenance/anchorEvent';
import { useProtectedStores, type ProtectedStores } from '../../../state';
import { useAnchorEnvironment } from './anchorEnvironment';

/**
 * Whether the event is confirmed saved to the user's account (design 10.4 step 3, R-8.9 AC2).
 * Cloud storage is the account itself. With device sync, the queue must be empty after a sync
 * run, so the event's own insert has been sent. A device-only or session-only record is not.
 */
export async function savedToAccount(stores: ProtectedStores): Promise<boolean> {
  if (stores.provenanceStorage === 'cloud') return true;
  if (stores.provenanceStorage !== 'device-sync' || stores.syncNow === null) return false;
  if (!(await stores.syncNow())) return false;
  const sync = stores.sync.getState();
  return sync.pendingOperations === 0 && sync.attentionOperations === 0;
}

/** The anchor pipeline's dependencies for the signed-in user, or null when anchoring is not configured. */
export function useAnchorDeps(): AnchorDeps | null {
  const stores = useProtectedStores();
  const env = useAnchorEnvironment();
  return useMemo(() => {
    if (!env.available) return null;
    return {
      chain: env.createChain(() => stores.wallet.getProvider()),
      repository: stores.repositories.provenance,
      wallet: stores.wallet,
      isOnline: () => navigator.onLine,
      isSavedToAccount: () => savedToAccount(stores),
      now: () => Math.floor(Date.now() / 1000),
      newId: () => crypto.randomUUID(),
    };
  }, [env, stores]);
}
