import type { AnchorFailureCode } from '../adapters/chain/anchorPort';
import type { AnchorTx, ProvenanceEvent } from '../core/model';
import { createStore, type Store } from './store';

/**
 * A transaction the wallet returned a hash for, whose fact could not be saved (design 10.4,
 * R-8.9 AC7). It stays in memory so the hash remains on screen, with a copy button, until a save
 * succeeds. The hash is the wallet's own return value.
 */
export interface UnsavedAnchor {
  readonly eventId: string;
  readonly transaction: AnchorTx;
  readonly accountChanged: boolean;
  readonly code: AnchorFailureCode;
}

export interface ProvenanceState {
  readonly events: readonly ProvenanceEvent[];
  /** Event ids with a submission in progress, so a second one cannot start from another view. */
  readonly submitting: readonly string[];
  readonly unsaved: readonly UnsavedAnchor[];
}

export function createProvenanceStore(): Store<ProvenanceState> {
  return createStore<ProvenanceState>({ events: [], submitting: [], unsaved: [] });
}

export const provenanceActions = {
  setEvents: (store: Store<ProvenanceState>, events: readonly ProvenanceEvent[]): void => {
    store.setState((s) => ({ ...s, events }));
  },
  addEvent: (store: Store<ProvenanceState>, event: ProvenanceEvent): void => {
    store.setState((s) => ({ ...s, events: [...s.events, event] }));
  },
  /** Replaces one event (after its transactions or checks changed). Adds it when absent. */
  replaceEvent: (store: Store<ProvenanceState>, event: ProvenanceEvent): void => {
    store.setState((s) => ({
      ...s,
      events: s.events.some((e) => e.id === event.id)
        ? s.events.map((e) => (e.id === event.id ? event : e))
        : [...s.events, event],
    }));
  },
  beginSubmitting: (store: Store<ProvenanceState>, eventId: string): void => {
    store.setState((s) =>
      s.submitting.includes(eventId) ? s : { ...s, submitting: [...s.submitting, eventId] },
    );
  },
  endSubmitting: (store: Store<ProvenanceState>, eventId: string): void => {
    store.setState((s) => ({ ...s, submitting: s.submitting.filter((id) => id !== eventId) }));
  },
  setUnsaved: (store: Store<ProvenanceState>, entry: UnsavedAnchor): void => {
    store.setState((s) => ({
      ...s,
      unsaved: [...s.unsaved.filter((u) => u.transaction.id !== entry.transaction.id), entry],
    }));
  },
  clearUnsaved: (store: Store<ProvenanceState>, transactionId: string): void => {
    store.setState((s) => ({
      ...s,
      unsaved: s.unsaved.filter((u) => u.transaction.id !== transactionId),
    }));
  },
};
