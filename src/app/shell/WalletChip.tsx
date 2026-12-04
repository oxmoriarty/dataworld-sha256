import { Wallet } from 'lucide-react';
import { useId, useState } from 'react';
import { useOptionalProtectedStores, useStoreSelector, type ProtectedStores } from '../../state';
import { WalletPanel } from '../wallet/WalletPanel';
import { walletStatusText } from '../wallet/walletText';

function ConnectedChip({ stores, chipClass }: { stores: ProtectedStores; chipClass: string }) {
  const state = useStoreSelector(stores.wallet, (s) => s);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <>
      <p className={chipClass} role="status">
        <Wallet aria-hidden="true" size={16} />
        {walletStatusText(state)}
      </p>
      <button
        type="button"
        className={`${chipClass} hover:bg-canvas-700`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        {state.status === 'disconnected' ? 'Connect wallet' : 'Wallet options'}
      </button>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-label="Wallet"
          className="bg-surface text-fg w-full max-w-prose space-y-3 rounded-md border border-border p-4"
        >
          <WalletPanel />
          <button
            type="button"
            className="underline"
            onClick={() => {
              setOpen(false);
            }}
          >
            Close
          </button>
        </div>
      )}
    </>
  );
}

/** The wallet chip of the header. Without signed-in stores it only states that no wallet is connected. */
export function WalletChip({ chipClass }: { chipClass: string }) {
  const stores = useOptionalProtectedStores();
  if (!stores) {
    return (
      <p className={chipClass}>
        <Wallet aria-hidden="true" size={16} />
        Wallet: not connected
      </p>
    );
  }
  return <ConnectedChip stores={stores} chipClass={chipClass} />;
}
