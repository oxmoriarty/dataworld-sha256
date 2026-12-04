/**
 * Submit, progress, outcome and recovery for one record (design 10.3, 10.4, R-8.8, R-8.9, R-9).
 *
 * The wallet is asked to sign only from the confirm button of the pre-sign dialog, after the
 * pipeline's checks and simulation passed. Pressing Submit never sends anything by itself.
 * Without a wallet the control says so and everything else in the app is unaffected.
 */
import { useEffect, useRef, useState } from 'react';
import { FAUCET_GUIDE_URL } from '../../../adapters/chain/constants';
import { deriveStatus } from '../../../core/events';
import type { ProvenanceEvent } from '../../../core/model/types';
import {
  prepareAnchor,
  recoverAnchor,
  saveUnsavedTransaction,
  settleTransaction,
  submitPrepared,
  type AnchorDeps,
  type AnchorOutcome,
  type AnchorStage,
  type PreparedAnchor,
  type SettleResult,
} from '../../../services/provenance/anchorEvent';
import {
  provenanceActions,
  useProtectedStores,
  useStoreSelector,
  type ProtectedStores,
} from '../../../state';
import { useConnectionGate } from '../../connectivityOnly';
import { buttonClass, secondaryButtonClass } from '../../public/FormField';
import { CopyButton } from '../../wallet/CopyButton';
import { ExplorerLink } from '../../wallet/ExplorerLink';
import {
  explorerAddressUrl,
  explorerTxUrl,
  NETWORK_LABEL,
  PUBLIC_DATA_STATEMENT,
  shortAddress,
  WALLET_NEEDED_TEXT,
} from '../../wallet/walletText';
import { useAnchorEnvironment } from './anchorEnvironment';
import {
  ACCOUNT_CHANGED_TEXT,
  NOT_SAVED_REASON,
  RECOVERY_FOUND_TEXT,
  RECOVERY_KNOWN_TEXT,
  RECOVERY_NONE_TEXT,
  settleText,
  STAGE_TEXT,
  SUBMIT_LABEL,
  SYNC_WAIT_REASON,
} from './anchorWording';
import { useAnchorDeps } from './useAnchorDeps';

type Notice = {
  readonly tone: 'info' | 'error';
  readonly text: string;
  readonly code?: string;
} | null;

async function reloadEvent(stores: ProtectedStores, id: string): Promise<void> {
  const fresh = await stores.repositories.provenance.getEvent(id);
  if (fresh.ok) provenanceActions.replaceEvent(stores.provenance, fresh.value);
}

function PreSignDialog({
  prepared,
  working,
  stage,
  onConfirm,
  onCancel,
}: {
  prepared: PreparedAnchor;
  working: boolean;
  stage: AnchorStage | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={`presign-${prepared.eventId}`}
      className="space-y-3 rounded-md border-2 border-fg p-4"
      data-testid="presign-dialog"
    >
      <h4
        id={`presign-${prepared.eventId}`}
        ref={heading}
        tabIndex={-1}
        className="text-base font-semibold"
      >
        Review before your wallet opens
      </h4>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="font-medium">Network</dt>
        <dd>{NETWORK_LABEL}</dd>
        <dt className="font-medium">Contract</dt>
        <dd className="break-all">
          <ExplorerLink href={explorerAddressUrl(prepared.contract)}>
            {prepared.contract}
          </ExplorerLink>
        </dd>
        <dt className="font-medium">Function</dt>
        <dd>
          <code>anchor(bytes32)</code>
        </dd>
        <dt className="font-medium">Hash to anchor</dt>
        <dd className="break-all font-mono" data-testid="presign-hash">
          {prepared.eventHash}
        </dd>
        <dt className="font-medium">From wallet address</dt>
        <dd className="break-all" data-testid="presign-account">
          {prepared.account}
        </dd>
      </dl>
      <p data-testid="presign-statement" className="font-medium">
        {PUBLIC_DATA_STATEMENT}
      </p>
      <p className="text-sm">
        The simulation succeeded, so the contract would accept this call. Your wallet then asks you
        to approve one transaction and shows its network fee.
      </p>
      {working && stage !== null && <p role="status">{STAGE_TEXT[stage]}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} disabled={working} onClick={onConfirm}>
          Confirm and open my wallet
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={working}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function UnsavedNotice({
  hash,
  accountChanged,
  busy,
  onRetry,
}: {
  hash: `0x${string}`;
  accountChanged: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border-4 border-fg p-4"
      data-testid="unsaved-transaction"
    >
      <p className="text-base font-semibold">
        The transaction was sent, but its hash could not be saved.
      </p>
      <p>
        Your wallet sent this transaction. Copy the hash and keep it. This record is not shown as
        local while the transaction exists, and nothing else is needed to see the result on
        Basescan.
      </p>
      <p className="break-all font-mono text-lg font-semibold" data-testid="unsaved-hash">
        {hash}
      </p>
      <p className="flex flex-wrap items-center gap-3">
        <CopyButton value={hash} label="Copy transaction hash" />
        <ExplorerLink href={explorerTxUrl(hash)}>View on Basescan</ExplorerLink>
      </p>
      {accountChanged && <p>{ACCOUNT_CHANGED_TEXT}</p>}
      <button type="button" className={buttonClass} disabled={busy} onClick={onRetry}>
        Try saving again
      </button>
    </div>
  );
}

export function AnchorControls({ event }: { event: ProvenanceEvent }) {
  const stores = useProtectedStores();
  const env = useAnchorEnvironment();
  const deps = useAnchorDeps();
  const submitGate = useConnectionGate('anchorSubmit');
  const receiptGate = useConnectionGate('anchorReceiptCheck');
  const recoverGate = useConnectionGate('anchorRecover');
  const online = !submitGate.blocked;
  const walletState = useStoreSelector(stores.wallet, (s) => s);
  const submittingIds = useStoreSelector(stores.provenance, (s) => s.submitting);
  const unsavedAll = useStoreSelector(stores.provenance, (s) => s.unsaved);
  const pendingOps = useStoreSelector(stores.sync, (s) => s.pendingOperations);
  const attentionOps = useStoreSelector(stores.sync, (s) => s.attentionOperations);
  const [prepared, setPrepared] = useState<PreparedAnchor | null>(null);
  const [stage, setStage] = useState<AnchorStage | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [rejected, setRejected] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [receiptNote, setReceiptNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A dialog left open when the user navigates away must not keep the record marked as submitting.
  const open = useRef({ dialog: false, busy: false });
  useEffect(() => {
    open.current = { dialog: prepared !== null, busy };
  });
  useEffect(
    () => () => {
      if (open.current.dialog && !open.current.busy) {
        provenanceActions.endSubmitting(stores.provenance, event.id);
      }
    },
    [stores, event.id],
  );

  const derived = deriveStatus(event);
  const submitting = submittingIds.includes(event.id);
  const unsaved = unsavedAll.filter((u) => u.eventId === event.id);
  const settled = derived.txStatus === 'confirmed';
  const waiting = derived.txStatus === 'submitted';
  const working = checking || submitting;

  // Why Submit is unavailable. Every reason is shown; the button is disabled while any holds.
  const reasons: string[] = [];
  if (!env.available) reasons.push(env.reason);
  if (walletState.status === 'disconnected' || walletState.status === 'connecting') {
    reasons.push(WALLET_NEEDED_TEXT);
  }
  if (walletState.status === 'wrong_network') {
    reasons.push('Your wallet is not on Base Sepolia. Switch the network in the wallet panel.');
  }
  if (submitGate.reason !== null) reasons.push(submitGate.reason);
  if (stores.provenanceStorage === 'session' || stores.provenanceStorage === 'device') {
    reasons.push(NOT_SAVED_REASON);
  } else if (stores.provenanceStorage === 'device-sync' && (pendingOps > 0 || attentionOps > 0)) {
    reasons.push(SYNC_WAIT_REASON);
  }

  const clear = () => {
    setPrepared(null);
    setStage(null);
    setChecking(false);
  };

  const handleOutcome = async (outcome: AnchorOutcome) => {
    if (outcome.kind === 'rejected') {
      setRejected(true);
      setNotice({
        tone: 'info',
        text: 'You declined the request in your wallet. Nothing was sent and nothing was changed. You can try again.',
      });
    } else if (outcome.kind === 'failed') {
      setNotice({ tone: 'error', text: outcome.failure.message, code: outcome.failure.code });
    } else if (outcome.kind === 'unsaved') {
      provenanceActions.setUnsaved(stores.provenance, {
        eventId: event.id,
        transaction: outcome.transaction,
        accountChanged: outcome.accountChanged,
        code: outcome.failure.code,
      });
      setNotice(null);
    } else {
      setNotice({
        tone: outcome.settle.kind === 'check_failed' ? 'error' : 'info',
        text: settleText(outcome.settle),
      });
      if (outcome.accountChanged) setReceiptNote(ACCOUNT_CHANGED_TEXT);
      await reloadEvent(stores, event.id);
    }
  };

  const startSubmit = async (current: AnchorDeps) => {
    setNotice(null);
    setRejected(false);
    setRecovery(null);
    setChecking(true);
    provenanceActions.beginSubmitting(stores.provenance, event.id);
    try {
      const result = await prepareAnchor(current, event.id);
      if (!result.ok) {
        setNotice({ tone: 'error', text: result.error.message, code: result.error.code });
        provenanceActions.endSubmitting(stores.provenance, event.id);
        return;
      }
      setPrepared(result.value);
    } catch {
      setNotice({ tone: 'error', text: 'The checks could not be completed. Nothing was sent.' });
      provenanceActions.endSubmitting(stores.provenance, event.id);
    } finally {
      setChecking(false);
    }
  };

  const confirm = async (current: AnchorDeps, ready: PreparedAnchor) => {
    setBusy(true);
    try {
      const outcome = await submitPrepared(current, ready, setStage);
      await handleOutcome(outcome);
    } catch {
      setNotice({
        tone: 'error',
        text: 'The submission failed. Check your wallet before trying again.',
      });
    } finally {
      provenanceActions.endSubmitting(stores.provenance, event.id);
      setBusy(false);
      clear();
    }
  };

  const cancel = () => {
    provenanceActions.endSubmitting(stores.provenance, event.id);
    clear();
  };

  const checkReceipts = async (current: AnchorDeps) => {
    setBusy(true);
    setReceiptNote(null);
    try {
      const results: SettleResult[] = [];
      for (const tx of event.transactions) {
        if (tx.receipt === 'pending') {
          results.push(await settleTransaction(current, tx, { wait: false }));
        }
      }
      await reloadEvent(stores, event.id);
      setReceiptNote(results.length === 0 ? null : (results.map(settleText)[0] ?? null));
    } finally {
      setBusy(false);
    }
  };

  const retrySave = async (current: AnchorDeps) => {
    const entry = unsaved[0];
    if (!entry) return;
    setBusy(true);
    try {
      const saved = await saveUnsavedTransaction(current, event.id, entry.transaction);
      if (saved.ok) {
        provenanceActions.clearUnsaved(stores.provenance, entry.transaction.id);
        await reloadEvent(stores, event.id);
        setNotice({ tone: 'info', text: settleText(saved.value) });
      }
    } finally {
      setBusy(false);
    }
  };

  const recover = async (current: AnchorDeps) => {
    setBusy(true);
    setRecovery(null);
    try {
      const out = await recoverAnchor(current, event.id);
      if (out.kind === 'failed') setRecovery(out.failure.message);
      else if (out.kind === 'none') setRecovery(RECOVERY_NONE_TEXT);
      else if (out.kind === 'already_recorded') setRecovery(RECOVERY_KNOWN_TEXT);
      else {
        setRecovery(RECOVERY_FOUND_TEXT);
        await reloadEvent(stores, event.id);
      }
    } finally {
      setBusy(false);
    }
  };

  const canAct = deps !== null && online && !busy && !working;
  const canRecover =
    canAct && walletState.status === 'connected' && stores.provenanceStorage !== 'session';

  return (
    <div className="space-y-3" data-testid="anchor-controls">
      {unsaved.map((u) => (
        <UnsavedNotice
          key={u.transaction.id}
          hash={u.transaction.txHash}
          accountChanged={u.accountChanged}
          busy={busy || deps === null || !online}
          onRetry={() => {
            if (deps) void retrySave(deps);
          }}
        />
      ))}

      {!settled && !waiting && (
        <div className="space-y-2">
          <button
            type="button"
            className={buttonClass}
            disabled={reasons.length > 0 || deps === null || working || prepared !== null}
            aria-describedby={reasons.length > 0 ? `reasons-${event.id}` : undefined}
            onClick={() => {
              if (deps) void startSubmit(deps);
            }}
          >
            {rejected ? 'Try again' : SUBMIT_LABEL}
          </button>
          {reasons.length > 0 && (
            <ul
              id={`reasons-${event.id}`}
              className="space-y-1 text-sm"
              data-testid="submit-reasons"
            >
              {reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {waiting && (
        <div className="space-y-1">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={!canAct}
            {...receiptGate.describedBy}
            onClick={() => {
              if (deps) void checkReceipts(deps);
            }}
          >
            Check receipt again
          </button>
          {receiptGate.note}
        </div>
      )}

      {checking && <p role="status">{STAGE_TEXT.checking}</p>}
      {prepared !== null && deps !== null && (
        <PreSignDialog
          prepared={prepared}
          working={busy}
          stage={stage}
          onConfirm={() => void confirm(deps, prepared)}
          onCancel={cancel}
        />
      )}
      {prepared === null && stage !== null && <p role="status">{STAGE_TEXT[stage]}</p>}

      {notice !== null && (
        <div
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className="space-y-1"
          data-testid="anchor-notice"
        >
          <p className="font-medium">{notice.text}</p>
          {notice.code === 'insufficient_funds' && (
            <p className="text-sm">
              <ExplorerLink href={FAUCET_GUIDE_URL}>
                Where to get Base Sepolia test ETH
              </ExplorerLink>
            </p>
          )}
          {notice.code === 'wrong_network' && (
            <p className="text-sm">Switch the network from the wallet panel, then submit again.</p>
          )}
        </div>
      )}
      {receiptNote !== null && (
        <p role="status" className="text-sm" data-testid="receipt-note">
          {receiptNote}
        </p>
      )}

      {!settled && (
        <div className="space-y-1">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={!canRecover}
            {...recoverGate.describedBy}
            onClick={() => {
              if (deps) void recover(deps);
            }}
          >
            Find an existing anchor
          </button>
          <p className="text-sm text-fg-muted">
            Scans Base Sepolia for an anchor of this record by the connected wallet address and
            records its transaction.{' '}
            {!recoverGate.blocked && walletState.status !== 'connected'
              ? 'Needs a connected wallet on Base Sepolia.'
              : ''}
          </p>
          {recoverGate.note}
          {recovery !== null && (
            <p role="status" data-testid="recovery-result">
              {recovery}
            </p>
          )}
        </div>
      )}
      {walletState.status === 'connected' && (
        <p className="text-sm text-fg-muted">
          Wallet {shortAddress(walletState.address)} on {NETWORK_LABEL}.
        </p>
      )}
    </div>
  );
}
