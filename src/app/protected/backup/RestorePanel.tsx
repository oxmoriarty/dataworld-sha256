import { useCallback, useId, useImperativeHandle, useState, type Ref } from 'react';
import { readBackupText } from '../../../adapters/backup/gzip';
import { sha256Bytes } from '../../../adapters/backup/sha256';
import { loadKeccak256 } from '../../../adapters/chain/lazyKeccak';
import { MAX_IMPORT_BYTES, planRestore } from '../../../core/backup';
import { NAME_MAX } from '../../../core/model/validate';
import {
  existingEventHashes,
  inspectBackup,
  runRestore,
  type BackupPreview,
  type RestoreFailure,
  type RestoreOutcome,
} from '../../../services/backup';
import { summarizeWorld, useProtectedStores, worldActions } from '../../../state';
import { Link } from '../../router/Link';
import { buttonClass } from '../../public/FormField';
import {
  RESTORE_NEW_WORLD_NOTE,
  RESTORE_NOTICE,
  RESTORE_STAGE_TEXT,
  DATASET_MISMATCH_TEXT,
  SKIP_REASON_TEXT,
  badEventsText,
  datasetMismatchEventsText,
  duplicateEventsText,
} from './wording';

type State =
  | { readonly status: 'idle' }
  | { readonly status: 'reading' }
  | { readonly status: 'invalid'; readonly issues: readonly { field: string; issue: string }[] }
  | {
      readonly status: 'preview';
      readonly preview: BackupPreview;
      /** Restorable records whose hash the account already holds. `null`: could not be checked. */
      readonly duplicates: number | null;
    }
  | { readonly status: 'restoring'; readonly preview: BackupPreview }
  | { readonly status: 'failed'; readonly failure: RestoreFailure; readonly preview: BackupPreview }
  | { readonly status: 'done'; readonly outcome: RestoreOutcome; readonly name: string };

const MAX_LISTED = 10;

async function bytesOf(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(new Uint8Array(reader.result as ArrayBuffer));
    };
    reader.onerror = () => {
      reject(new Error('read failed'));
    };
    reader.readAsArrayBuffer(file);
  });
}

function PreviewBody({
  preview,
  duplicates,
}: {
  preview: BackupPreview;
  duplicates: number | null;
}) {
  const { file, integrity, counts } = preview;
  return (
    <div className="space-y-3" data-testid="restore-preview">
      <p>
        This file holds the world <strong>{file.world.name}</strong>, exported on{' '}
        {new Date(file.exportedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC by app version{' '}
        {file.appVersion}.
      </p>
      <dl
        className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm"
        data-testid="restore-counts"
      >
        <dt className="font-medium">Entities</dt>
        <dd>{counts.entities}</dd>
        <dt className="font-medium">Relationships</dt>
        <dd>{counts.relationships}</dd>
        <dt className="font-medium">Scenarios</dt>
        <dd>{counts.scenarios}</dd>
        <dt className="font-medium">Saved results</dt>
        <dd>{counts.results}</dd>
        <dt className="font-medium">Reports</dt>
        <dd>{counts.reports}</dd>
        <dt className="font-medium">Provenance records</dt>
        <dd>{counts.events}</dd>
        <dt className="font-medium">Transactions</dt>
        <dd>{counts.transactions}</dd>
        <dt className="font-medium">Verification checks</dt>
        <dd>{counts.checks}</dd>
        <dt className="font-medium">Saved layout positions</dt>
        <dd>{counts.positions}</dd>
      </dl>
      {integrity.datasetHash.matches === false ? (
        <div
          role="alert"
          data-testid="dataset-hash-warning"
          className="space-y-2 rounded-md border-2 border-fg p-3"
        >
          <p>{DATASET_MISMATCH_TEXT}</p>
          {integrity.datasetMismatchEvents.length > 0 ? (
            <p data-testid="dataset-mismatch-events">
              {datasetMismatchEventsText(integrity.datasetMismatchEvents.length)}
            </p>
          ) : null}
        </div>
      ) : null}
      {integrity.eventHashMismatches.length > 0 ? (
        <p role="alert" data-testid="bad-events" className="rounded-md border-2 border-fg p-3">
          {badEventsText(integrity.eventHashMismatches.length)}
        </p>
      ) : null}
      {duplicates !== null && duplicates > 0 ? (
        <p role="note" data-testid="duplicate-events">
          {duplicateEventsText(duplicates)}
        </p>
      ) : null}
      {duplicates === null && counts.events > 0 ? (
        <p role="note" data-testid="duplicates-unknown">
          Your existing records could not be read, so it is not known whether some of these are
          already in your account.
        </p>
      ) : null}
    </div>
  );
}

/** What the page can ask of the restore flow: check a backup file it already holds (from the account). */
export interface RestoreHandle {
  inspect(bytes: Uint8Array): void;
}

export function RestorePanel({ handle }: { handle?: Ref<RestoreHandle> }) {
  const stores = useProtectedStores();
  const [state, setState] = useState<State>({ status: 'idle' });
  const [name, setName] = useState('');
  const fileId = useId();
  const nameId = useId();
  const noticeId = useId();

  const inspectBytes = useCallback(
    async (bytes: Uint8Array) => {
      setState({ status: 'reading' });
      if (bytes.length > MAX_IMPORT_BYTES) {
        setState({ status: 'invalid', issues: [{ field: '(file)', issue: 'too_large' }] });
        return;
      }
      const inspected = await inspectBackup(bytes, {
        sha256: sha256Bytes,
        keccak256: loadKeccak256,
        readText: readBackupText,
      });
      if (!inspected.ok) {
        setState({
          status: 'invalid',
          issues: inspected.error.issues.map((i) => ({ field: i.field, issue: i.issue })),
        });
        return;
      }
      const preview = inspected.value;
      const held =
        preview.file.provenance.length > 0
          ? await existingEventHashes(stores.repositories.provenance)
          : new Set<string>();
      const bad = new Set(preview.integrity.eventHashMismatches);
      const duplicates =
        held === null
          ? null
          : preview.file.provenance.filter((e) => !bad.has(e.id) && held.has(e.eventHash)).length;
      setName(`${preview.file.world.name} (restored)`.slice(0, NAME_MAX));
      setState({ status: 'preview', preview, duplicates });
    },
    [stores],
  );

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setState({ status: 'reading' });
    if (file.size > MAX_IMPORT_BYTES) {
      setState({ status: 'invalid', issues: [{ field: '(file)', issue: 'too_large' }] });
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = await bytesOf(file);
    } catch {
      setState({ status: 'invalid', issues: [{ field: '(file)', issue: 'unreadable' }] });
      return;
    }
    await inspectBytes(bytes);
  };

  useImperativeHandle(
    handle,
    () => ({
      inspect: (bytes) => {
        void inspectBytes(bytes);
      },
    }),
    [inspectBytes],
  );

  const restore = async (preview: BackupPreview) => {
    const trimmed = name.trim();
    const plan = planRestore(
      preview.file,
      preview.integrity,
      () => crypto.randomUUID(),
      trimmed === '' ? {} : { name: trimmed.slice(0, NAME_MAX) },
    );
    if (!plan.ok) {
      setState({
        status: 'invalid',
        issues: plan.error.issues.map((i) => ({ field: i.field, issue: i.issue })),
      });
      return;
    }
    setState({ status: 'restoring', preview });
    const result = await runRestore(stores.repositories, plan.value);
    if (!result.ok) {
      setState({ status: 'failed', failure: result.error, preview });
      return;
    }
    const location = stores.deviceSync
      ? 'device-queued'
      : stores.cloud
        ? 'cloud-synced'
        : stores.provenanceStorage === 'device'
          ? 'local-draft'
          : 'session';
    worldActions.addWorld(stores.world, summarizeWorld(result.value.world), location);
    setState({ status: 'done', outcome: result.value, name: result.value.world.name });
  };

  return (
    <div className="space-y-3">
      <p className="max-w-prose" id={noticeId} data-testid="restore-notice">
        {RESTORE_NOTICE}
      </p>
      <p className="max-w-prose text-sm text-fg-muted">{RESTORE_NEW_WORLD_NOTE}</p>
      <div className="space-y-1">
        <label htmlFor={fileId} className="font-medium">
          Backup file
        </label>
        <input
          id={fileId}
          type="file"
          accept=".json,.gz,application/json,application/gzip"
          aria-describedby={noticeId}
          disabled={state.status === 'reading' || state.status === 'restoring'}
          onChange={(e) => {
            const input = e.currentTarget;
            void choose(input.files?.[0]).finally(() => {
              input.value = '';
            });
          }}
        />
      </div>
      {state.status === 'reading' ? <p role="status">Checking the file</p> : null}
      {state.status === 'invalid' ? (
        <div
          role="alert"
          data-testid="restore-invalid"
          className="space-y-2 rounded-md border-2 border-fg p-3"
        >
          <p>This file cannot be restored. Nothing was saved.</p>
          <ul className="list-disc pl-5 text-sm">
            {state.issues.slice(0, MAX_LISTED).map((i, n) => (
              <li key={`${i.field}-${i.issue}-${String(n)}`}>
                {i.field}: {i.issue}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {state.status === 'preview' || state.status === 'restoring' || state.status === 'failed' ? (
        <>
          <PreviewBody
            preview={state.preview}
            duplicates={state.status === 'preview' ? state.duplicates : null}
          />
          <div className="space-y-1">
            <label htmlFor={nameId} className="font-medium">
              Name of the new world
            </label>
            <input
              id={nameId}
              type="text"
              maxLength={NAME_MAX}
              className="block w-full max-w-md rounded-md border border-border bg-surface px-2 py-1"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          </div>
          {state.status === 'failed' ? (
            <p role="alert" data-testid="restore-failed">
              Restore failed while saving {RESTORE_STAGE_TEXT[state.failure.stage] ?? 'the data'}.{' '}
              {state.failure.rolledBack
                ? 'What this restore had saved was removed again. Nothing you had before was changed.'
                : 'Some of what this restore saved could not be removed. Nothing you had before was changed. Look for the new world in your list.'}
            </p>
          ) : null}
          <button
            type="button"
            className={buttonClass}
            disabled={state.status === 'restoring' || name.trim() === ''}
            onClick={() => {
              void restore(state.preview);
            }}
          >
            {state.status === 'restoring' ? 'Restoring' : 'Restore as a new world'}
          </button>
        </>
      ) : null}
      {state.status === 'done' ? (
        <div className="space-y-2" role="status" data-testid="restore-done">
          <p>
            Restored as a new world <strong>{state.name}</strong>: {state.outcome.counts.scenarios}{' '}
            scenarios, {state.outcome.counts.results} saved results, {state.outcome.counts.reports}{' '}
            reports, {state.outcome.counts.events} provenance records with{' '}
            {state.outcome.counts.transactions} transactions (restored, not yet checked) and{' '}
            {state.outcome.counts.checks} earlier checks (kept as history).
          </p>
          {state.outcome.skipped.length > 0 ? (
            <div data-testid="restore-skipped" className="space-y-1">
              <p>{String(state.outcome.skipped.length)} provenance record(s) were left out:</p>
              <ul className="list-disc pl-5 text-sm">
                {state.outcome.skipped.slice(0, MAX_LISTED).map((s) => (
                  <li key={s.originalId}>
                    Record {s.originalId}: {SKIP_REASON_TEXT[s.reason]}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p data-testid="restore-done-notice">{RESTORE_NOTICE}</p>
          <p>
            <Link to="/app/provenance" className="underline">
              Open Provenance
            </Link>
          </p>
        </div>
      ) : null}
    </div>
  );
}
