import { useId, useMemo, useState } from 'react';
import {
  deriveStatus,
  parseJsonSafely,
  previousCheckLabel,
  statusLabel,
} from '../../../core/events';
import type { ProvenanceEvent } from '../../../core/model/types';
import { exportVerificationBundle } from '../../../services/provenance/exportBundle';
import { buttonClass, secondaryButtonClass } from '../../public/FormField';
import { downloadTextFile } from '../../worlds/downloadFile';
import { AnchorControls } from './AnchorControls';
import { DeleteEventControl } from './DeleteEventControl';
import { TransactionList } from './TransactionList';
import { VerifyControl } from './VerifyControl';
import {
  BUNDLE_WARNING,
  RESTORED_PENDING_TEXT,
  RESTORED_SETTLED_TEXT,
  SALT_WARNING,
  TYPE_LABEL,
} from './wording';

function formatTime(seconds: number): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

interface Parsed {
  readonly data: unknown;
  readonly worldDatasetHash: unknown;
}

function parseEnvelope(canonicalJson: string): Parsed | null {
  const parsed = parseJsonSafely(canonicalJson);
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) return null;
  const record = parsed.value as Record<string, unknown>;
  return { data: record.data, worldDatasetHash: record.worldDatasetHash };
}

/** Status text comes from `statusLabel`, the only producer of the verified wording. */
export function StatusChip({ event }: { event: ProvenanceEvent }) {
  const derived = deriveStatus(event);
  return (
    <span
      data-testid="status-chip"
      data-status={derived.status}
      className="inline-block rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-xs font-medium"
    >
      {statusLabel(derived)}
    </span>
  );
}

function ExportControl({ event }: { event: ProvenanceEvent }) {
  const warningId = useId();
  const [confirming, setConfirming] = useState(false);
  const built = useMemo(() => exportVerificationBundle(event), [event]);
  if (!built.ok) {
    return (
      <div className="space-y-1" data-testid="export-unavailable">
        <button
          type="button"
          disabled
          aria-describedby={warningId}
          className={secondaryButtonClass}
        >
          Export verification bundle
        </button>
        <p id={warningId} className="text-sm text-fg-muted">
          {built.error.message}
        </p>
      </div>
    );
  }
  const file = built.value;
  return (
    <div className="space-y-2">
      {!confirming ? (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            setConfirming(true);
          }}
        >
          Export verification bundle
        </button>
      ) : (
        <div
          role="group"
          aria-labelledby={warningId}
          className="space-y-2 rounded-md border border-border p-3"
          data-testid="export-warning"
        >
          <p id={warningId} className="text-sm">
            <strong>Before you export.</strong> {BUNDLE_WARNING}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                downloadTextFile(file.filename, file.text, 'application/json');
                setConfirming(false);
              }}
            >
              Download bundle
            </button>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => {
                setConfirming(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One saved record: status, payload viewer, private salt behind a warning, and bundle export. */
export function EventCard({ event }: { event: ProvenanceEvent }) {
  const envelope = useMemo(() => parseEnvelope(event.canonicalJson), [event.canonicalJson]);
  const derived = deriveStatus(event);
  const restoredTxs = event.transactions.filter((t) => t.restored === true);
  return (
    <li
      className="space-y-3 rounded-md border border-border p-4"
      data-testid="event-card"
      data-event-id={event.id}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">{TYPE_LABEL[event.type]}</h3>
        <StatusChip event={event} />
        {derived.check !== null && (
          <span className="text-sm text-fg-muted">Last check: {derived.check.result}</span>
        )}
      </div>
      {derived.history.length > 0 && (
        <ul className="space-y-1 text-sm text-fg-muted" data-testid="check-history">
          {derived.history.map((check) => (
            <li key={check.id} data-testid="previous-check">
              {previousCheckLabel(check, formatTime(check.checkedAt))}
            </li>
          ))}
        </ul>
      )}
      {restoredTxs.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="restored-transactions">
          {restoredTxs.map((tx) => (
            <li key={tx.id} className="break-all">
              <span className="font-mono">{tx.txHash}</span>:{' '}
              {tx.receipt === 'pending' ? RESTORED_PENDING_TEXT : RESTORED_SETTLED_TEXT}
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="font-medium">Created</dt>
        <dd>{formatTime(event.createdAt)}</dd>
        {event.entityKey !== undefined && (
          <>
            <dt className="font-medium">Entity key</dt>
            <dd className="break-all">{event.entityKey}</dd>
          </>
        )}
        <dt className="font-medium">Event hash</dt>
        <dd className="break-all font-mono" data-testid="event-hash">
          {event.eventHash}
        </dd>
      </dl>
      <details>
        <summary className="cursor-pointer font-medium">Payload</summary>
        <div className="space-y-1 pt-2">
          {envelope === null ? (
            <p>This record could not be read.</p>
          ) : (
            <pre
              className="overflow-x-auto rounded-md bg-surface-subtle p-3 text-xs"
              data-testid="payload"
              tabIndex={0}
            >
              {JSON.stringify(envelope.data, null, 2)}
            </pre>
          )}
          <p className="text-sm text-fg-muted">
            Only the event hash can be made public. The payload stays in your records.
          </p>
        </div>
      </details>
      <details>
        <summary className="cursor-pointer font-medium">Salt and full record</summary>
        <div className="space-y-2 pt-2">
          <p role="note" className="text-sm" data-testid="salt-warning">
            <strong>Keep the salt private.</strong> {SALT_WARNING}
          </p>
          <p className="break-all font-mono text-sm" data-testid="salt">
            {event.salt}
          </p>
          <pre
            className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-surface-subtle p-3 text-xs"
            data-testid="canonical-json"
            tabIndex={0}
          >
            {event.canonicalJson}
          </pre>
        </div>
      </details>
      <TransactionList transactions={event.transactions.filter((t) => t.restored !== true)} />
      <AnchorControls event={event} />
      <VerifyControl event={event} />
      <ExportControl event={event} />
      <DeleteEventControl event={event} />
    </li>
  );
}
