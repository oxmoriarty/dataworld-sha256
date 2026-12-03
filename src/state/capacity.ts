import type { CapacityKind } from '../services/capacity/capacityMessage';
import { createStore, type Store } from './store';

/**
 * Whether the shared platform reported a limit (R-14.7). No counter, no usage figure, no per-user
 * state: only that a write was refused as `capacity`, what kind, and whether a deletion was
 * refused too. It is cleared by the user (Retry) or by the next success the UI reports. Nothing is
 * persisted.
 */
export interface CapacityState {
  readonly blocked: { readonly kind: CapacityKind; readonly deletionRefused: boolean } | null;
}

export function createCapacityStore(): Store<CapacityState> {
  return createStore<CapacityState>({ blocked: null });
}

export const capacityActions = {
  /** A cloud call was refused as `capacity`. `deletion` marks a delete or removal that was refused. */
  report: (
    store: Store<CapacityState>,
    kind: CapacityKind,
    options: { readonly deletion?: boolean } = {},
  ): void => {
    store.setState((s) => ({
      blocked: {
        // A `space` report outranks `service`: it is the one the user can act on.
        kind: s.blocked?.kind === 'space' ? 'space' : kind,
        deletionRefused: (s.blocked?.deletionRefused ?? false) || options.deletion === true,
      },
    }));
  },
  clear: (store: Store<CapacityState>): void => {
    store.setState({ blocked: null });
  },
};
