import type { Scenario } from '../core/model';
import { createStore, type Store } from './store';

export interface ScenarioState {
  readonly scenarios: readonly Scenario[];
  readonly activeScenarioId: string | null;
}

export function createScenarioStore(): Store<ScenarioState> {
  return createStore<ScenarioState>({ scenarios: [], activeScenarioId: null });
}

export const scenarioActions = {
  setScenarios: (store: Store<ScenarioState>, scenarios: readonly Scenario[]): void => {
    store.setState((s) => ({ ...s, scenarios }));
  },
  setActiveScenario: (store: Store<ScenarioState>, activeScenarioId: string | null): void => {
    store.setState((s) => ({ ...s, activeScenarioId }));
  },
};
