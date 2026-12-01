import { createStore, type Store } from './store';

export interface ViewState {
  readonly selectedEntityKey: string | null;
  readonly searchQuery: string;
}

export function createViewStore(): Store<ViewState> {
  return createStore<ViewState>({ selectedEntityKey: null, searchQuery: '' });
}

export const viewActions = {
  selectEntity: (store: Store<ViewState>, selectedEntityKey: string | null): void => {
    store.setState((s) => ({ ...s, selectedEntityKey }));
  },
  setSearchQuery: (store: Store<ViewState>, searchQuery: string): void => {
    store.setState((s) => ({ ...s, searchQuery }));
  },
};
