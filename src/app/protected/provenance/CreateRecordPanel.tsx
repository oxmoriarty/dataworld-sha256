import { useId, useState, type SyntheticEvent } from 'react';
import { EVENT_TYPES, OPERATIONAL_STATES, type EventType } from '../../../core/events';
import type { World } from '../../../core/model/types';
import type { AppError } from '../../../core/result/errors';
import {
  createProvenanceRecord,
  type CreateRecordError,
  type RecordDraft,
} from '../../../services/provenance/createRecord';
import { provenanceActions, useProtectedStores, type ActiveScenarioRun } from '../../../state';
import { buttonClass, inputClass } from '../../public/FormField';
import { Link } from '../../router/Link';
import { SALT_WARNING, SAVED_TEXT, TYPE_LABEL } from './wording';

const TYPE_HELP: Readonly<Record<EventType, string>> = {
  dataset_snapshot: 'Fingerprints the whole world: its entities and relationships.',
  scenario_report:
    'Records the disrupted and affected entities and relationships of the scenario that is shown.',
  entity_state_change:
    'Records a state change that you declare for one entity, with an optional short note.',
};

const ISSUE_TEXT: Readonly<Record<string, string>> = {
  'note:too_long': 'The note is longer than 280 characters.',
  'note:empty': 'The note is empty. Leave it out instead.',
  'newState:unchanged': 'The new state must differ from the previous state.',
};

function describeError(error: CreateRecordError): string {
  if (error.kind === 'dataset_mismatch') {
    return 'The data of this world does not match its stored fingerprint, so no record was created. Re-import the world or restore it from a backup.';
  }
  if (error.kind === 'validation') {
    const known = error.issues
      .map((i) => ISSUE_TEXT[`${i.field}:${i.issue}`])
      .filter((t): t is string => t !== undefined);
    return known.length > 0 ? known.join(' ') : 'The record is not valid, so nothing was saved.';
  }
  return describeStoreError(error);
}

function describeStoreError(error: AppError): string {
  switch (error.kind) {
    case 'not_found':
      return 'This world is not saved, so a record cannot be linked to it. Nothing was saved.';
    case 'unavailable':
      return 'The service could not be reached. Nothing was saved. Try again.';
    case 'permission_denied':
      return 'You are not allowed to save this record. Nothing was saved.';
    default:
      return 'The record could not be saved. Nothing was saved.';
  }
}

async function loadDeps() {
  // viem is loaded here, on first use, so the Provenance route itself stays small.
  const { viemKeccak256, webCryptoRandomBytes } = await import('../../../adapters/chain/keccak');
  return {
    keccak256: viemKeccak256,
    randomBytes: webCryptoRandomBytes,
    now: () => Math.floor(Date.now() / 1000),
    newId: () => crypto.randomUUID(),
  };
}

export interface CreateRecordPanelProps {
  readonly world: World;
  /** True when the world exists only in this session while records go to the cloud. */
  readonly worldNotSaved: boolean;
  /** The scenario run shown for this world, or null. */
  readonly run: ActiveScenarioRun | null;
  readonly initialType: EventType | null;
  readonly initialEntityKey: string | null;
}

type Outcome =
  | { readonly kind: 'saved'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string };

export function CreateRecordPanel(props: CreateRecordPanelProps) {
  const { world, run, worldNotSaved } = props;
  const stores = useProtectedStores();
  const uid = useId();
  const [type, setType] = useState<EventType>(props.initialType ?? 'dataset_snapshot');
  const [entityKey, setEntityKey] = useState(props.initialEntityKey ?? '');
  const [previousState, setPreviousState] = useState('operational');
  const [newState, setNewState] = useState('offline');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const blocked: string | null = worldNotSaved
    ? 'This world exists only in this session. Save a copy of it to your account first, then create records for the copy.'
    : type === 'scenario_report' && run === null
      ? 'No scenario is shown for this world. Run one in the Scenario Lab first.'
      : null;

  const draft = (): RecordDraft | null => {
    setFieldError(null);
    if (type === 'dataset_snapshot') return { type };
    if (type === 'scenario_report') {
      if (run === null) return null;
      const p = run.result.propagation;
      return {
        type,
        disrupted: p.disrupted,
        affected: p.affected,
        affectedRelationships: p.affectedRelationships,
        flowTypes: run.flowTypes,
      };
    }
    const key = entityKey.trim();
    if (!world.entities.some((e) => e.key === key)) {
      setFieldError('This key is not an entity in the selected world.');
      return null;
    }
    const trimmed = note.trim();
    return {
      type,
      entityKey: key,
      previousState: previousState === 'offline' ? 'offline' : 'operational',
      newState: newState === 'offline' ? 'offline' : 'operational',
      ...(trimmed === '' ? {} : { note: trimmed }),
    };
  };

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy || blocked !== null) return;
    const d = draft();
    if (d === null) return;
    setBusy(true);
    setOutcome(null);
    try {
      const deps = await loadDeps();
      const result = await createProvenanceRecord(stores.repositories.provenance, world, d, deps);
      if (result.ok) {
        provenanceActions.addEvent(stores.provenance, result.value);
        setOutcome({ kind: 'saved', message: SAVED_TEXT[stores.provenanceStorage] });
        if (d.type === 'entity_state_change') setNote('');
      } else {
        setOutcome({ kind: 'failed', message: describeError(result.error) });
      }
    } catch {
      setOutcome({
        kind: 'failed',
        message: 'The record could not be created. Nothing was saved.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby={`${uid}-title`}
      className="space-y-4 rounded-md border border-border p-4"
      data-testid="create-record"
    >
      <h2 id={`${uid}-title`} className="text-lg font-semibold">
        Create a provenance record
      </h2>
      <p className="text-sm text-fg-muted">
        Records are created and saved without a wallet. The hash is computed in your browser.
      </p>
      <form
        onSubmit={(e) => {
          void submit(e);
        }}
        className="space-y-4"
        noValidate
      >
        <fieldset className="space-y-2">
          <legend className="font-medium">Record type</legend>
          {EVENT_TYPES.map((t) => (
            <label key={t} className="flex items-start gap-2">
              <input
                type="radio"
                name={`${uid}-type`}
                value={t}
                checked={type === t}
                onChange={() => {
                  setType(t);
                  setOutcome(null);
                  setFieldError(null);
                }}
              />
              <span>
                {TYPE_LABEL[t]}
                <span className="block text-sm text-fg-muted">{TYPE_HELP[t]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {type === 'entity_state_change' && (
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor={`${uid}-key`} className="block font-medium">
                Entity key
              </label>
              <input
                id={`${uid}-key`}
                className={inputClass}
                value={entityKey}
                onChange={(e) => {
                  setEntityKey(e.target.value);
                }}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? `${uid}-key-error` : undefined}
              />
              {fieldError && (
                <p id={`${uid}-key-error`} className="text-sm font-medium">
                  <span aria-hidden="true">Error: </span>
                  {fieldError}
                </p>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['previous', 'Previous state', previousState, setPreviousState],
                  ['new', 'New state', newState, setNewState],
                ] as const
              ).map(([id, label, value, set]) => (
                <div key={id} className="space-y-1">
                  <label htmlFor={`${uid}-${id}`} className="block font-medium">
                    {label}
                  </label>
                  <select
                    id={`${uid}-${id}`}
                    className={inputClass}
                    value={value}
                    onChange={(e) => {
                      set(e.target.value);
                    }}
                  >
                    {OPERATIONAL_STATES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <label htmlFor={`${uid}-note`} className="block font-medium">
                Note (optional, up to 280 characters)
              </label>
              <textarea
                id={`${uid}-note`}
                className={inputClass}
                rows={2}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                }}
              />
            </div>
          </div>
        )}
        {blocked !== null && (
          <p className="text-sm" data-testid="create-blocked">
            {blocked}{' '}
            {type === 'scenario_report' && run === null && (
              <Link to="/app/scenarios" className="underline">
                Go to Scenario Lab
              </Link>
            )}
          </p>
        )}
        <button
          type="submit"
          className={buttonClass}
          disabled={busy || blocked !== null}
          aria-busy={busy}
        >
          {busy ? 'Creating' : 'Create record'}
        </button>
      </form>
      <div role="status" aria-live="polite" data-testid="create-outcome" className="space-y-2">
        {outcome?.kind === 'saved' && (
          <>
            <p className="font-medium">{outcome.message}</p>
            <p className="text-sm">
              Status: Local only. It has not been submitted to any blockchain. No wallet was needed.
            </p>
            <p className="text-sm" data-testid="create-salt-warning">
              <strong>Keep the salt private.</strong> {SALT_WARNING}
            </p>
          </>
        )}
      </div>
      {outcome?.kind === 'failed' && (
        <p role="alert" className="font-medium" data-testid="create-failed">
          {outcome.message}
        </p>
      )}
    </section>
  );
}
