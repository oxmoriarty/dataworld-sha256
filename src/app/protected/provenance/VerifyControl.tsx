/**
 * On-chain verification of one own record (R-8.7, R-10.1, R-10.2). The result view always carries
 * the meaning text. The verified wording comes only from `statusLabel` and `verifyResultLabel`
 * (`core/events/status`). Offline, the control is disabled and says why (R-10.1 AC7, R-16.4).
 */
import { useId, useState } from 'react';
import {
  VERIFICATION_MEANING_TEXT,
  deriveStatus,
  statusLabel,
  verifyResultLabel,
  type VerifyResult,
} from '../../../core/events';
import type { ProvenanceEvent } from '../../../core/model/types';
import {
  NO_TRANSACTION_TO_VERIFY,
  verificationTarget,
  verifyOwnEvent,
} from '../../../services/provenance/verifyOwnEvent';
import { provenanceActions, useProtectedStores } from '../../../state';
import { secondaryButtonClass } from '../../public/FormField';
import { useOnline } from '../../wallet/useOnline';
import { shortAddress } from '../../wallet/walletText';
import { useAnchorEnvironment } from './anchorEnvironment';

export const VERIFY_OFFLINE_REASON =
  'Checking the chain needs a connection. You are offline. Your record and its hash are still on this device.';
export const CHECK_NOT_SAVED_TEXT =
  'The result is shown here, but it could not be saved to your records. Nothing else changed.';

export function formatBlockTime(seconds: number): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

/** The text of one result, built only from the result and the label helpers. */
export function resultHeadline(result: VerifyResult, checkedAt: number | null): string {
  const label = verifyResultLabel(result);
  if (result.result === 'match') {
    const when = checkedAt === null ? '' : ` at ${formatBlockTime(checkedAt)}`;
    return `${label}${when} against block ${result.blockNumber}`;
  }
  if (result.result === 'not_found') {
    return `${label}, checked against block ${result.blockNumber}`;
  }
  return label;
}

function ResultView({
  result,
  checkedAt,
  saveFailed,
}: {
  result: VerifyResult;
  checkedAt: number | null;
  saveFailed: boolean;
}) {
  return (
    <div
      className="space-y-2 rounded-md border border-border p-3"
      data-testid="verify-result"
      data-result={result.result}
    >
      <p role="status" className="font-medium" data-testid="verify-headline">
        {resultHeadline(result, checkedAt)}
      </p>
      {result.result !== 'match' && <p>{result.message}</p>}
      {result.result === 'match' && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="font-medium">Anchored by</dt>
          <dd className="break-all" data-testid="verify-submitter">
            <span title={result.submitter}>{shortAddress(result.submitter)}</span>
          </dd>
          <dt className="font-medium">Block time</dt>
          <dd data-testid="verify-block-time">
            {formatBlockTime(Number(result.onchainTimestamp))}
          </dd>
        </dl>
      )}
      {saveFailed && <p role="alert">{CHECK_NOT_SAVED_TEXT}</p>}
      <p className="text-sm" data-testid="verify-meaning">
        {VERIFICATION_MEANING_TEXT}
      </p>
    </div>
  );
}

export function VerifyControl({ event }: { event: ProvenanceEvent }) {
  const stores = useProtectedStores();
  const env = useAnchorEnvironment();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [shown, setShown] = useState<{
    result: VerifyResult;
    checkedAt: number | null;
    saveFailed: boolean;
  } | null>(null);
  const reasonId = useId();
  const derived = deriveStatus(event);

  const reasons: string[] = [];
  if (verificationTarget(event) === null) reasons.push(NO_TRANSACTION_TO_VERIFY);
  if (!env.available) reasons.push(env.reason);
  if (!online) reasons.push(VERIFY_OFFLINE_REASON);

  const run = async () => {
    if (!env.available || busy) return;
    setBusy(true);
    setShown(null);
    setFailure(null);
    try {
      const out = await verifyOwnEvent(
        {
          verify: env.createVerifier(),
          repository: stores.repositories.provenance,
          now: () => Math.floor(Date.now() / 1000),
          newId: () => crypto.randomUUID(),
        },
        event,
      );
      if (out.kind === 'done') {
        setShown({
          result: out.result,
          checkedAt: out.check?.checkedAt ?? null,
          saveFailed: out.saveFailed,
        });
        if (out.check !== null) {
          const fresh = await stores.repositories.provenance.getEvent(event.id);
          if (fresh.ok) provenanceActions.replaceEvent(stores.provenance, fresh.value);
        }
      }
    } catch {
      setFailure('The check could not be completed. Nothing was saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="verify-control">
      <button
        type="button"
        className={secondaryButtonClass}
        disabled={reasons.length > 0 || busy}
        aria-describedby={reasons.length > 0 ? reasonId : undefined}
        onClick={() => void run()}
      >
        {derived.status === 'verified' ? 'Check on-chain again' : 'Check on-chain'}
      </button>
      {reasons.length > 0 && (
        <ul id={reasonId} className="space-y-1 text-sm" data-testid="verify-reasons">
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {busy && <p role="status">Reading the contract on Base Sepolia.</p>}
      {failure !== null && <p role="alert">{failure}</p>}
      {shown !== null && <ResultView {...shown} />}
      {shown === null && derived.status === 'verified' && (
        <p className="text-sm" data-testid="verified-line">
          {statusLabel(derived)} at {formatBlockTime(derived.checkedAt)} against block{' '}
          {derived.blockNumber}.
        </p>
      )}
      {shown === null && derived.status === 'verified' && (
        <p className="text-sm text-fg-muted">{VERIFICATION_MEANING_TEXT}</p>
      )}
    </div>
  );
}
