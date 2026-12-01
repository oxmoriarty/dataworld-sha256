import type { WorldSummary } from '../core/model';
import { createStore, type Store } from './store';

/** R-1.2 AC5 */
export type WorldLocation = 'cloud-synced' | 'cloud-pending' | 'local-draft' | 'sample';
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface WorldListItem {
  readonly summary: WorldSummary;
  readonly location: WorldLocation;
}

export interface WorldState {
  readonly worlds: readonly WorldListItem[];
  readonly activeWorldId: string | null;
  readonly status: LoadStatus;
}

export function createWorldStore(): Store<WorldState> {
  return createStore<WorldState>({ worlds: [], activeWorldId: null, status: 'idle' });
}

export const worldActions = {
  setStatus: (store: Store<WorldState>, status: LoadStatus): void => {
    store.setState((s) => ({ ...s, status }));
  },
  setWorlds: (store: Store<WorldState>, worlds: readonly WorldListItem[]): void => {
    store.setState((s) => ({ ...s, worlds, status: 'ready' }));
  },
  setActiveWorld: (store: Store<WorldState>, activeWorldId: string | null): void => {
    store.setState((s) => ({ ...s, activeWorldId }));
  },
};
