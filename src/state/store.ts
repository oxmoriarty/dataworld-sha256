/** Minimal external store. State objects are immutable; replace, never mutate. */

export type Listener = () => void;

export interface ReadableStore<S> {
  getState: () => S;
  subscribe: (listener: Listener) => () => void;
  isDestroyed: () => boolean;
}

export interface Store<S> extends ReadableStore<S> {
  setState: (next: S | ((prev: S) => S)) => void;
  /** Clears listeners and drops every later write. */
  destroy: () => void;
}

export function createStore<S>(initial: S): Store<S> {
  let state = initial;
  let destroyed = false;
  let listeners = new Set<Listener>();

  return {
    getState: () => state,
    isDestroyed: () => destroyed,
    subscribe(listener) {
      if (destroyed) return () => undefined;
      // Wrap so the same function can be subscribed twice independently.
      const entry: Listener = () => {
        listener();
      };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    setState(next) {
      if (destroyed) return;
      const value = typeof next === 'function' ? (next as (prev: S) => S)(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      const errors: unknown[] = [];
      for (const entry of [...listeners]) {
        // Skip listeners removed by an earlier listener or by destroy().
        if (!listeners.has(entry)) continue;
        try {
          entry();
        } catch (error) {
          errors.push(error);
        }
      }
      // Every listener has run and the state is committed. Surface the first failure to the writer.
      if (errors.length > 0) throw errors[0];
    },
    destroy() {
      destroyed = true;
      listeners = new Set();
    },
  };
}
