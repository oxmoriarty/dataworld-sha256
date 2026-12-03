import {
  createWalletSession,
  type WalletSession,
  type WalletSessionDeps,
  type WalletSessionState,
} from '../adapters/chain/walletSession';
import { createStore, type Store } from './store';

export type WalletState = WalletSessionState;

/**
 * In-memory wallet state plus the session controller (design 10.3). It is created with the
 * protected application and holds nothing across a reload. `reset` drops the provider and its
 * listeners without calling the wallet, and is what the session lifecycle calls on logout,
 * expiry and user switch (`createProtectedStores().destroy()`).
 */
export interface WalletStore extends Store<WalletState>, WalletSession {
  /** Back to `disconnected`. Wallet state never survives a session or a change of user. */
  reset: () => void;
}

export function createWalletStore(options: Omit<WalletSessionDeps, 'state'> = {}): WalletStore {
  const store = createStore<WalletState>({ status: 'disconnected' });
  const session = createWalletSession({ ...options, state: store });
  return {
    ...store,
    ...session,
    destroy() {
      // Listeners on the provider go first, then the store stops accepting writes.
      session.reset();
      store.destroy();
    },
  };
}
