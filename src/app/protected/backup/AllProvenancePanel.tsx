import { useState } from 'react';
import { collectAllProvenance, type AllProvenanceExport } from '../../../services/backup';
import { useProtectedStores } from '../../../state';
import { buttonClass, secondaryButtonClass } from '../../public/FormField';
import { downloadTextFile } from '../../worlds/downloadFile';
import { BUNDLE_WARNING } from '../provenance/wording';
import { KIND_LABEL, REASON_TEXT, leftOutSummary } from './wording';

type State =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly all: AllProvenanceExport };

/**
 * "Export all my provenance records" (R-18.2 AC4): one verification bundle file per record that
 * has a transaction. It includes records whose world was deleted. No new file format.
 */
export function AllProvenancePanel() {
  const stores = useProtectedStores();
  const [state, setState] = useState<State>({ status: 'idle' });

  const load = () => {
    setState({ status: 'loading' });
    void collectAllProvenance(stores.repositories.provenance).then(
      (result) => {
        setState(result.ok ? { status: 'ready', all: result.value } : { status: 'error' });
      },
      () => {
        setState({ status: 'error' });
      },
    );
  };

  return (
    <div className="space-y-3">
      <p className="max-w-prose">
        Downloads one verification bundle for every record of yours that has a transaction,
        including records whose world was deleted. Each file is the same bundle as &ldquo;Export
        verification bundle&rdquo; on a record.
      </p>
      {state.status === 'idle' ? (
        <button type="button" className={secondaryButtonClass} onClick={load}>
          Export all my provenance records
        </button>
      ) : null}
      {state.status === 'loading' ? <p role="status">Reading your records</p> : null}
      {state.status === 'error' ? (
        <p role="alert" data-testid="all-error">
          Could not read your records, so nothing was exported. Try again when the connection is
          back.
        </p>
      ) : null}
      {state.status === 'ready' ? (
        <div className="space-y-2" data-testid="all-ready">
          <p data-testid="all-count">
            {String(state.all.files.length)} of {String(state.all.total)} records can be exported as
            bundles.
            {state.all.withoutTransaction > 0
              ? ` ${String(state.all.withoutTransaction)} have no transaction yet, so there is nothing for a bundle to name. They are not included.`
              : ''}
          </p>
          {state.all.leftOut.length > 0 ? (
            <div
              role="alert"
              data-testid="all-left-out"
              className="space-y-1 rounded-md border-2 border-fg p-3"
            >
              <p>{leftOutSummary(state.all.leftOut.length)}</p>
              <ul className="list-disc pl-5 text-sm">
                {state.all.leftOut.slice(0, 20).map((r, i) => (
                  <li key={`${r.id ?? 'unknown'}-${String(i)}`}>
                    {KIND_LABEL[r.kind]} {r.id ?? '(no readable id)'}: {REASON_TEXT[r.reason]}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p role="note" data-testid="all-warning">
            <strong>Before you export.</strong> {BUNDLE_WARNING} Your browser may ask whether to
            allow several downloads.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={state.all.files.length === 0}
              onClick={() => {
                for (const f of state.all.files)
                  downloadTextFile(f.filename, f.text, 'application/json');
              }}
            >
              Download {String(state.all.files.length)} bundle
              {state.all.files.length === 1 ? '' : 's'}
            </button>
            <button type="button" className={secondaryButtonClass} onClick={load}>
              Read the records again
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
