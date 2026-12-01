import type { ProvenanceEvent } from '../core/model';
import { createStore, type Store } from './store';

export interface ProvenanceState {
  readonly events: readonly ProvenanceEvent[];
}

export function createProvenanceStore(): Store<ProvenanceState> {
  return createStore<ProvenanceState>({ events: [] });
}

export const provenanceActions = {
  setEvents: (store: Store<ProvenanceState>, events: readonly ProvenanceEvent[]): void => {
    store.setState({ events });
  },
  addEvent: (store: Store<ProvenanceState>, event: ProvenanceEvent): void => {
    store.setState((s) => ({ events: [...s.events, event] }));
  },
};
