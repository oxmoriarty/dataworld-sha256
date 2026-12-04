/**
 * The wallet controls (design 10.3 "Where wallet UI appears", R-9.1, R-9.2, R-9.5). The header
 * chip and the Account page show this same panel over the same store. Nothing here runs on load:
 * discovery starts on the "Connect wallet" click, and connecting asks the wallet for accounts and
 * the chain id only. No input accepts a key or phrase.
 *
 * The discovered provider objects stay in a ref. React state holds only names and icons.
 */
import { useId, useRef, useState } from 'react';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_NAME } from '../../adapters/chain/constants';
import {
  BASE_SEPOLIA_REQUIREMENT_TEXT,
  type RevokeOutcome,
} from '../../adapters/chain/walletSession';
import type { DiscoveredWallet, WalletInfo } from '../../adapters/chain/walletDiscovery';
import { useOptionalProtectedStores, useStoreSelector, type ProtectedStores } from '../../state';
import { buttonClass, secondaryButtonClass } from '../public/FormField';
import { CopyButton } from './CopyButton';
import {
  DISCONNECT_NOTE,
  NETWORK_LABEL,
  NO_WALLET_FOUND_TEXT,
  REVOKE_TEXT,
  shortAddress,
} from './walletText';

type Picker =
  | { readonly status: 'closed' }
  | { readonly status: 'looking' }
  | { readonly status: 'open'; readonly wallets: readonly WalletInfo[] };

function WalletIcon({ wallet }: { wallet: WalletInfo }) {
  return wallet.icon === null ? null : (
    <img src={wallet.icon} alt="" width={20} height={20} className="inline-block" />
  );
}

/** The wallet controls. They need the signed-in stores that hold the wallet state. */
export function WalletPanel() {
  const stores = useOptionalProtectedStores();
  if (!stores) return <p>Wallet controls are available when you are signed in.</p>;
  return <SignedInWalletPanel stores={stores} />;
}

function SignedInWalletPanel({ stores }: { stores: ProtectedStores }) {
  const wallet = stores.wallet;
  const state = useStoreSelector(wallet, (s) => s);
  const found = useRef<readonly DiscoveredWallet[]>([]);
  const [picker, setPicker] = useState<Picker>({ status: 'closed' });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();

  const openPicker = async () => {
    setMessage(null);
    setPicker({ status: 'looking' });
    const list = await wallet.discover();
    found.current = list;
    setPicker({
      status: 'open',
      wallets: list.map((w) => ({
        id: w.id,
        name: w.name,
        icon: w.icon,
        rdns: w.rdns,
        source: w.source,
      })),
    });
  };

  const connect = async (id: string) => {
    const target = found.current.find((w) => w.id === id);
    if (!target || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await wallet.connect(target);
      if (!result.ok) setMessage(result.error.message);
      setPicker({ status: 'closed' });
    } finally {
      found.current = [];
      setBusy(false);
    }
  };

  const switchNetwork = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await wallet.ensureBaseSepolia();
      if (!result.ok) setMessage(result.error.message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async (revoke: boolean) => {
    setBusy(true);
    try {
      const outcome: RevokeOutcome = await wallet.disconnect({ revokePermissions: revoke });
      setMessage(outcome === 'not_requested' ? DISCONNECT_NOTE : REVOKE_TEXT[outcome]);
    } finally {
      setBusy(false);
    }
  };

  const chooseWallet = async () => {
    // Switching is a disconnect, then the picker.
    await disconnect(false);
    await openPicker();
  };

  return (
    <div className="space-y-3" data-testid="wallet-panel" aria-labelledby={titleId}>
      <p id={titleId} className="font-medium" role="status" data-testid="wallet-state">
        {state.status === 'disconnected' && 'Not connected'}
        {state.status === 'connecting' && `Connecting to ${state.wallet.name}`}
        {state.status === 'connected' && 'Connected'}
        {state.status === 'wrong_network' && 'Connected, wrong network'}
      </p>

      {(state.status === 'connected' || state.status === 'wrong_network') && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="font-medium">Wallet</dt>
          <dd className="inline-flex items-center gap-2">
            <WalletIcon wallet={state.wallet} />
            {state.wallet.name}
          </dd>
          <dt className="font-medium">Address</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span title={state.address} data-testid="wallet-address">
              {shortAddress(state.address)}
            </span>
            <CopyButton value={state.address} label="Copy wallet address" />
          </dd>
          <dt className="font-medium">Network</dt>
          <dd data-testid="wallet-network">
            {state.status === 'connected'
              ? NETWORK_LABEL
              : state.chainId === null
                ? 'Unknown network'
                : `Chain id ${String(state.chainId)}`}
          </dd>
        </dl>
      )}

      {state.status === 'wrong_network' && (
        <div className="space-y-2" data-testid="network-switch">
          <p>
            <strong>
              {BASE_SEPOLIA_NAME} (chain id {String(BASE_SEPOLIA_CHAIN_ID)}) is required.
            </strong>{' '}
            {BASE_SEPOLIA_REQUIREMENT_TEXT}
          </p>
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => void switchNetwork()}
          >
            Switch to {BASE_SEPOLIA_NAME}
          </button>
        </div>
      )}

      {state.status === 'disconnected' && picker.status === 'closed' && (
        <button
          type="button"
          className={buttonClass}
          disabled={busy}
          onClick={() => void openPicker()}
        >
          Connect wallet
        </button>
      )}

      {picker.status === 'looking' && <p role="status">Looking for wallets</p>}
      {picker.status === 'open' &&
        (picker.wallets.length === 0 ? (
          <p role="status" data-testid="no-wallet">
            {NO_WALLET_FOUND_TEXT}
          </p>
        ) : (
          <div role="group" aria-label="Choose a wallet" className="space-y-2">
            <p className="text-sm">
              Choose the wallet to connect. Connecting shares your public address and the network.
              It does not send a transaction.
            </p>
            <ul className="space-y-2">
              {picker.wallets.map((w) => (
                <li key={w.id}>
                  <button
                    type="button"
                    className={`${secondaryButtonClass} gap-2`}
                    disabled={busy}
                    onClick={() => void connect(w.id)}
                  >
                    <WalletIcon wallet={w} />
                    {w.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      {picker.status === 'open' && (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            setPicker({ status: 'closed' });
            found.current = [];
          }}
        >
          Cancel
        </button>
      )}

      {(state.status === 'connected' || state.status === 'wrong_network') && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={busy}
            onClick={() => void disconnect(false)}
          >
            Disconnect
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={busy}
            onClick={() => void disconnect(true)}
          >
            Disconnect and revoke access
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={busy}
            onClick={() => void chooseWallet()}
          >
            Switch wallet
          </button>
        </div>
      )}

      {message !== null && (
        <p role="status" data-testid="wallet-message">
          {message}
        </p>
      )}
    </div>
  );
}
