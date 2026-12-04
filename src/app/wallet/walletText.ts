/**
 * Wording and link helpers for wallet and anchoring UI. No viem: the header chip is part of the
 * entry bundle and imports this file.
 */
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_EXPLORER_URL,
  BASE_SEPOLIA_NAME,
} from '../../adapters/chain/constants';
import type { WalletSessionState } from '../../adapters/chain/walletSession';

export const NETWORK_LABEL = `${BASE_SEPOLIA_NAME} (chain id ${String(BASE_SEPOLIA_CHAIN_ID)})`;

/** Shown at the Submit control when no wallet is connected (R-9.5 AC3). */
export const WALLET_NEEDED_TEXT =
  'Submitting to Base Sepolia needs a connected wallet. You can create, keep, export and check records without one.';

/** Shown in the pre-sign dialog (R-8.6 AC2). */
export const PUBLIC_DATA_STATEMENT = 'Only this hash and your wallet address become public.';

export const NO_WALLET_FOUND_TEXT =
  'No browser wallet was found. Install a wallet extension and try again. Everything else in Data World keeps working without one.';

export const REVOKE_TEXT: Readonly<Record<'revoked' | 'unsupported' | 'failed', string>> = {
  revoked: 'Disconnected. This site no longer has access to your wallet accounts.',
  unsupported:
    'Disconnected here. Your wallet does not offer to revoke access from a site, so this site may stay authorized until you remove it in the wallet.',
  failed:
    'Disconnected here. The wallet did not revoke the access, so this site may stay authorized until you remove it in the wallet.',
};

export const DISCONNECT_NOTE =
  'Disconnecting only clears this app. Depending on your wallet, this site may stay authorized until you remove it there.';

export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/** One line for the header chip and the Dashboard. */
export function walletStatusText(state: WalletSessionState): string {
  switch (state.status) {
    case 'disconnected':
      return 'Wallet: not connected';
    case 'connecting':
      return 'Wallet: connecting';
    case 'connected':
      return `Wallet: ${shortAddress(state.address)} on ${BASE_SEPOLIA_NAME}`;
    case 'wrong_network':
      return `Wallet: ${shortAddress(state.address)}, wrong network`;
  }
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Basescan transaction page, or null when `hash` is not a transaction hash. */
export function explorerTxUrl(hash: string): string | null {
  return HASH.test(hash) ? `${BASE_SEPOLIA_EXPLORER_URL}/tx/${hash.toLowerCase()}` : null;
}

/** Basescan address page, or null when `address` is not an address. */
export function explorerAddressUrl(address: string): string | null {
  return ADDRESS.test(address)
    ? `${BASE_SEPOLIA_EXPLORER_URL}/address/${address.toLowerCase()}`
    : null;
}
