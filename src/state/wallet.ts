import type { Address } from '../core/model';
import { createStore, type Store } from './store';

export type WalletState =
  | { readonly status: 'disconnected' }
  | { readonly status: 'connected'; readonly address: Address; readonly chainId: number };

/** A wallet store with a `reset` that drops any connection state (logout, expiry, user switch). */
export interface WalletStore extends Store<WalletState> {
  /** Back to `disconnected`. Wallet state never survives a session or a change of user. */
  reset: () => void;
}

export function createWalletStore(): WalletStore {
  const store = createStore<WalletState>({ status: 'disconnected' });
  return {
    ...store,
    reset() {
      store.setState({ status: 'disconnected' });
    },
  };
}

export const walletActions = {
  connect: (store: Store<WalletState>, address: Address, chainId: number): void => {
    store.setState({ status: 'connected', address, chainId });
  },
  disconnect: (store: Store<WalletState>): void => {
    store.setState({ status: 'disconnected' });
  },
};
