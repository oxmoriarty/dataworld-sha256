/**
 * Save UI of the Scenario Lab (R-6.9): save the active run as a scenario with its result, and
 * list, open and recompute saved scenarios. Opening computes the scenario again and compares it
 * with the stored result; a difference is shown as a data problem.
 */
import { PendingSyncLabel } from '../../PendingSyncLabel';
import { useEffect, useId, useRef, useState } from 'react';
import type { Scenario, World } from '../../../core/model/types';
import {
  RESULT_NOTE_MESSAGES,
  reopenScenario,
  saveScenario,
} from '../../../services/scenarios/savedScenarios';
import {
  scenarioActions,
  useProtectedStores,
  useStoreSelector,
  type ActiveScenarioRun,
} from '../../../state';
import { secondaryButtonClass } from '../../public/FormField';
import { ACCOUNT_UNAFFECTED, deleteScenarioText } from '../../../services/storage/deletionWording';
import { ConfirmDelete } from '../../worlds/ConfirmDelete';
import { failedDeletionText } from '../../worlds/deletionFailure';
import {
  SAVED_WHERE,
  saveFailureMessage,
  unreadableResultsText,
} from '../../../services/scenarios/savedText';

const deps = () => ({ newId: () => crypto.randomUUID(), now: () => Date.now() });
const NAME_MAX = 120;

function defaultName(world: World, run: ActiveScenarioRun): string {
  const names = new Map(world.entities.map((e) => [e.key, e.name]));
  const first = run.disrupted.slice(0, 2).map((k) => names.get(k) ?? k);
  const more = run.disrupted.length > 2 ? ` and ${String(run.disrupted.length - 2)} more` : '';
  return `Offline: ${first.join(', ')}${more}`.slice(0, NAME_MAX);
}

export function SaveScenarioPanel({
  world,
  run,
  onSaved,
}: {
  world: World;
  run: ActiveScenarioRun;
  onSaved: () => void;
}) {
  const stores = useProtectedStores();
  const saved = useStoreSelector(stores.scenario, (s) => s.saved);
  const thisRunSaved = saved?.run === run ? saved : null;
  const nameId = useId();
  const [name, setName] = useState(() => defaultName(world, run));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const save = async () => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setMessage({ kind: 'error', text: 'Enter a name for the scenario.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    const out = await saveScenario(
      stores.repositories,
      {
        world,
        name: trimmed,
        disrupted: run.disrupted,
        flowTypes: run.flowTypes,
        result: run.result,
      },
      deps(),
    );
    if (!alive.current) return;
    setBusy(false);
    if (!out.ok) {
      setMessage({ kind: 'error', text: saveFailureMessage(out.error, 'scenario') });
      return;
    }
    scenarioActions.setSaved(stores.scenario, {
      run,
      scenarioId: out.value.scenario.id,
      resultId: out.value.result?.id ?? null,
    });
    const where = SAVED_WHERE[stores.provenanceStorage];
    setMessage({
      kind: 'ok',
      text: out.value.note ? `${where} ${RESULT_NOTE_MESSAGES[out.value.note]}` : where,
    });
    onSaved();
  };

  return (
    <section
      aria-labelledby="save-scenario-title"
      className="space-y-2"
      data-testid="save-scenario"
    >
      <h3 id="save-scenario-title" className="font-medium">
        Save this scenario
      </h3>
      <div className="max-w-md space-y-1">
        <label htmlFor={nameId} className="block text-sm font-medium">
          Scenario name
        </label>
        <input
          id={nameId}
          type="text"
          maxLength={NAME_MAX}
          className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-fg"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </div>
      <button
        type="button"
        className={secondaryButtonClass}
        disabled={busy || thisRunSaved !== null}
        onClick={() => {
          void save();
        }}
      >
        {thisRunSaved ? 'Scenario saved' : busy ? 'Saving' : 'Save scenario'}
      </button>
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} data-testid="save-scenario-message">
          {message.text}
        </p>
      )}
    </section>
  );
}

export interface OpenedScenario {
  readonly scenario: Scenario;
  readonly disrupted: readonly string[];
  readonly flowTypes: readonly string[];
  readonly result: ActiveScenarioRun['result'];
  readonly resultId: string | null;
  readonly comparison: 'match' | 'none' | 'mismatch';
}

export function SavedScenariosList({
  world,
  reloadKey,
  onOpen,
}: {
  world: World;
  /** Changes when a scenario was saved, so the list loads again. */
  reloadKey: number;
  onOpen: (opened: OpenedScenario) => void;
}) {
  const stores = useProtectedStores();
  const [items, setItems] = useState<readonly Scenario[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    void stores.repositories.scenarios.listScenarios(world.id).then((list) => {
      if (!live) return;
      if (list.ok) {
        setItems(list.value);
        setFailed(false);
      } else {
        setFailed(true);
      }
    });
    return () => {
      live = false;
    };
  }, [stores, world.id, reloadKey]);

  const open = async (scenario: Scenario) => {
    setStatus(null);
    const out = await reopenScenario(stores.repositories, world, scenario);
    if (!out.ok) {
      setStatus({ kind: 'error', text: 'This scenario could not be opened.' });
      return;
    }
    const v = out.value;
    onOpen({
      scenario,
      disrupted: v.disrupted,
      flowTypes: v.flowTypes,
      result: v.result,
      resultId: v.stored?.id ?? null,
      comparison: v.comparison,
    });
    const unreadable = v.unreadable > 0 ? ` ${unreadableResultsText(v.unreadable)}` : '';
    setStatus(
      v.comparison === 'mismatch'
        ? {
            kind: 'error',
            text: `The stored result of this scenario does not match the result computed now. This is a data problem. The result shown was computed now from the saved disrupted entities and flow types.${unreadable}`,
          }
        : {
            kind: v.unreadable > 0 ? 'error' : 'ok',
            text: `Opened ${scenario.name}.${unreadable}`,
          },
    );
  };

  const removeScenario = async (scenario: Scenario): Promise<string | null> => {
    const out = await stores.repositories.scenarios.deleteScenario(scenario.id);
    if (!out.ok && out.error.kind !== 'not_found') {
      return failedDeletionText(stores, `“${scenario.name}”`);
    }
    // The scenario and the results and reports under it are gone. If it is the one on screen,
    // drop the saved marker so it can be saved again.
    const saved = stores.scenario.getState().saved;
    if (saved?.scenarioId === scenario.id) scenarioActions.setSaved(stores.scenario, null);
    setItems((list) => list?.filter((x) => x.id !== scenario.id) ?? null);
    setStatus({
      kind: 'ok',
      text: `“${scenario.name}” was deleted with its stored results and reports. ${ACCOUNT_UNAFFECTED}`,
    });
    return null;
  };

  return (
    <section
      aria-labelledby="saved-scenarios-title"
      className="space-y-2"
      data-testid="saved-scenarios"
    >
      <h2 id="saved-scenarios-title" className="text-lg font-semibold">
        Saved scenarios
      </h2>
      {failed ? (
        <p role="alert">Saved scenarios could not be loaded.</p>
      ) : items === null ? (
        <p role="status">Loading saved scenarios</p>
      ) : items.length === 0 ? (
        <p className="text-fg-muted">No saved scenarios for this world.</p>
      ) : (
        <ul className="space-y-1">
          {items.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <span>
                {s.name} ({s.changes.length} disrupted)
              </span>
              <PendingSyncLabel id={s.id} />
              <button
                type="button"
                className={secondaryButtonClass}
                aria-label={`Open ${s.name}`}
                onClick={() => {
                  void open(s);
                }}
              >
                Open
              </button>
              <ConfirmDelete
                subject={`scenario ${s.name}`}
                text={deleteScenarioText(s.name)}
                onConfirm={() => removeScenario(s)}
              />
            </li>
          ))}
        </ul>
      )}
      {status && (
        <p role={status.kind === 'error' ? 'alert' : 'status'} data-testid="saved-scenarios-status">
          {status.text}
        </p>
      )}
    </section>
  );
}
