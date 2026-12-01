import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { ReadableStore } from './store';

interface Cache<S, T> {
  state: S;
  selection: T;
}

/**
 * Subscribes to a slice of a store. Selectors must be pure and cheap: they run
 * on every store change and during render. The snapshot stays referentially
 * stable while the state is unchanged or the new selection is equal.
 */
export function useStoreSelector<S, T>(
  store: ReadableStore<S>,
  selector: (state: S) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cache = useRef<Cache<S, T> | null>(null);

  const getSnapshot = useCallback((): T => {
    const state = store.getState();
    const previous = cache.current;
    if (previous?.state === state) return previous.selection;
    const selection = selector(state);
    if (previous && isEqual(previous.selection, selection)) {
      cache.current = { state, selection: previous.selection };
      return previous.selection;
    }
    cache.current = { state, selection };
    return selection;
  }, [store, selector, isEqual]);

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
