import type { Address } from '../core/model';
import { createStore, type Store } from './store';

export type WalletState =
  | { readonly status: 'disconnected' }
  | { readonly status: 'connected'; readonly address: Address; readonly chainId: number };

export function createWalletStore(): Store<WalletState> {
  return createStore<WalletState>({ status: 'disconnected' });
}

export const walletActions = {
  connect: (store: Store<WalletState>, address: Address, chainId: number): void => {
    store.setState({ status: 'connected', address, chainId });
  },
  disconnect: (store: Store<WalletState>): void => {
    store.setState({ status: 'disconnected' });
  },
};
