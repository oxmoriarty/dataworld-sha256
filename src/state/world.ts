import type { World, WorldSummary } from '../core/model';
import { createStore, type Store } from './store';

/**
 * R-1.2 AC5. `session` is a world that exists only in memory for this signed-in session (P3.7). It
 * is not saved anywhere and goes away on logout or reload. `local-draft` is stored in this user's
 * database on this device and is not in the cloud. `device-queued` is stored on this device and
 * waiting to be sent to the account (sync stage 3). `cloud-synced` is in the account and
 * unchanged since the last sync; `cloud-pending` is in the account with local changes still queued.
 * `sample` is the bundled synthetic sample world when nothing can be stored.
 */
export type WorldLocation =
  'cloud-synced' | 'cloud-pending' | 'device-queued' | 'local-draft' | 'sample' | 'session';
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface WorldListItem {
  readonly summary: WorldSummary;
  readonly location: WorldLocation;
}

export interface WorldState {
  readonly worlds: readonly WorldListItem[];
  readonly activeWorldId: string | null;
  readonly status: LoadStatus;
  /** Counts every `selectWorld` call, so choosing the selected world again is observable (design 16.13). */
  readonly selections: number;
}

export function createWorldStore(): Store<WorldState> {
  return createStore<WorldState>({
    worlds: [],
    activeWorldId: null,
    status: 'idle',
    selections: 0,
  });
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
  /** Adds the worlds that are not listed yet. The selection and the worlds already listed stay. */
  mergeWorlds: (store: Store<WorldState>, items: readonly WorldListItem[]): void => {
    store.setState((s) => {
      const known = new Set(s.worlds.map((w) => w.summary.id));
      const added = items.filter((w) => !known.has(w.summary.id));
      return {
        ...s,
        worlds: [...s.worlds, ...added],
        status: s.status === 'idle' ? 'ready' : s.status,
      };
    });
  },
  /**
   * Brings the worlds kept on the device (everything except the session-only sample and
   * session worlds) in line with `items`: adds new ones, updates summary and location, drops the
   * ones that are gone. The order of `items` is kept, session worlds stay first. A selection that
   * points at a dropped world is cleared.
   */
  syncDeviceWorlds: (store: Store<WorldState>, items: readonly WorldListItem[]): void => {
    store.setState((s) => {
      const session = s.worlds.filter((w) => w.location === 'sample' || w.location === 'session');
      const sessionIds = new Set(session.map((w) => w.summary.id));
      const device = items.filter((w) => !sessionIds.has(w.summary.id));
      const worlds = [...session, ...device];
      const stillThere = worlds.some((w) => w.summary.id === s.activeWorldId);
      return {
        ...s,
        worlds,
        activeWorldId: stillThere ? s.activeWorldId : null,
        status: s.status === 'idle' || s.status === 'loading' ? 'ready' : s.status,
      };
    });
  },
  /** Replaces the summary of a listed world (a rename), keeping its place and location. */
  updateSummary: (store: Store<WorldState>, summary: WorldSummary): void => {
    store.setState((s) => ({
      ...s,
      worlds: s.worlds.map((w) => (w.summary.id === summary.id ? { ...w, summary } : w)),
    }));
  },
  /**
   * Selects a listed world. An id that is not listed is ignored, so the selection stays valid.
   * Selecting the world that is already selected still counts, so a failed load can be retried.
   */
  selectWorld: (store: Store<WorldState>, id: string): void => {
    store.setState((s) =>
      s.worlds.some((w) => w.summary.id === id)
        ? { ...s, activeWorldId: id, selections: s.selections + 1 }
        : s,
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
