import type { World, WorldSummary } from '../core/model';
import { createStore, type Store } from './store';

/**
 * R-1.2 AC5. `session` is a world that exists only in memory for this signed-in session (P3.7). It
 * is not saved anywhere and goes away on logout or reload. The cloud and local-draft values are
 * set by later tasks. `sample` is the bundled synthetic sample world.
 */
export type WorldLocation = 'cloud-synced' | 'cloud-pending' | 'local-draft' | 'sample' | 'session';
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
  /** Adds or replaces a world by id and selects it. */
  addWorld: (store: Store<WorldState>, summary: WorldSummary, location: WorldLocation): void => {
    store.setState((s) => {
      const item: WorldListItem = { summary, location };
      const exists = s.worlds.some((w) => w.summary.id === summary.id);
      const worlds = exists
        ? s.worlds.map((w) => (w.summary.id === summary.id ? item : w))
        : [...s.worlds, item];
      return { ...s, worlds, activeWorldId: summary.id, status: 'ready' };
    });
  },
  /** Selects a listed world. An id that is not listed is ignored, so the selection stays valid. */
  selectWorld: (store: Store<WorldState>, id: string): void => {
    store.setState((s) =>
      s.worlds.some((w) => w.summary.id === id) ? { ...s, activeWorldId: id } : s,
    );
  },
  /** Drops a world that is gone. Clears the selection if it pointed at it. */
  removeWorld: (store: Store<WorldState>, id: string): void => {
    store.setState((s) => ({
      ...s,
      worlds: s.worlds.filter((w) => w.summary.id !== id),
      activeWorldId: s.activeWorldId === id ? null : s.activeWorldId,
    }));
  },
};

export function summarizeWorld(world: World): WorldSummary {
  const { entities, relationships, ...rest } = world;
  return { ...rest, entityCount: entities.length, relationshipCount: relationships.length };
}
