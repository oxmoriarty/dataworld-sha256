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

export interface ScenarioState {
  readonly scenarios: readonly Scenario[];
  readonly activeScenarioId: string | null;
  readonly activeRun: ActiveScenarioRun | null;
}

export function createScenarioStore(): Store<ScenarioState> {
  return createStore<ScenarioState>({ scenarios: [], activeScenarioId: null, activeRun: null });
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
  /** Drops the active run. Does nothing when there is none. */
  resetRun: (store: Store<ScenarioState>): void => {
    store.setState((s) => (s.activeRun === null ? s : { ...s, activeRun: null }));
  },
};
