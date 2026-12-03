import type { Scenario } from '../core/model';
import type { ScenarioResult } from '../core/simulation';
import { createStore, type Store } from './store';

/**
 * The scenario run that is currently shown (P7.5). It lives in session state only: it is never
 * written to a repository, and dropping it (reset) is the whole of "reset". The World is not
 * touched by a run.
 */
export interface ActiveScenarioRun {
  readonly worldId: string;
  readonly worldRevision: number;
  /** Valid, distinct, sorted disrupted entity keys. */
  readonly disrupted: readonly string[];
  readonly flowTypes: readonly string[];
  readonly result: ScenarioResult;
}

/**
 * Where a run was saved (R-6.9, R-7.5). It belongs to one run: once the run is replaced or reset,
 * the reference no longer matches `activeRun` and is ignored. `resultId` is null when only the
 * scenario could be stored (the result was too large).
 */
export interface SavedRunRef {
  readonly run: ActiveScenarioRun;
  readonly scenarioId: string;
  readonly resultId: string | null;
}

export interface ScenarioState {
  readonly scenarios: readonly Scenario[];
  readonly activeScenarioId: string | null;
  readonly activeRun: ActiveScenarioRun | null;
  readonly saved: SavedRunRef | null;
}

export function createScenarioStore(): Store<ScenarioState> {
  return createStore<ScenarioState>({
    scenarios: [],
    activeScenarioId: null,
    activeRun: null,
    saved: null,
  });
}

export const scenarioActions = {
  setScenarios: (store: Store<ScenarioState>, scenarios: readonly Scenario[]): void => {
    store.setState((s) => ({ ...s, scenarios }));
  },
  setActiveScenario: (store: Store<ScenarioState>, activeScenarioId: string | null): void => {
    store.setState((s) => ({ ...s, activeScenarioId }));
  },
  setActiveRun: (store: Store<ScenarioState>, activeRun: ActiveScenarioRun | null): void => {
    store.setState((s) => ({ ...s, activeRun }));
  },
  setSaved: (store: Store<ScenarioState>, saved: SavedRunRef | null): void => {
    store.setState((s) => ({ ...s, saved }));
  },
  /** Drops the active run. Does nothing when there is none. */
  resetRun: (store: Store<ScenarioState>): void => {
    store.setState((s) => (s.activeRun === null ? s : { ...s, activeRun: null }));
  },
};
