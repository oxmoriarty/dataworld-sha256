/**
 * Several tabs of one browser on one fake project: every tab has its own session store, local data
 * owner, protected stores and sync controller, while the IndexedDB factory (the browser's
 * database), the fake project, the Web Locks and the BroadcastChannels are shared (`fakeTabs.ts`).
 * Each tab reaches the project through a client that records its calls, can hold its writes
 * mid-flight, and can die: a dead tab's calls never return and its lock is freed, as when a page
 * crashes. TEST SUPPORT ONLY.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { viemKeccak256 } from '../adapters/chain/keccak';
import { createCloudBackend } from '../adapters/cloud/cloudBackend';
import type { CloudClient } from '../adapters/cloud/cloudClient';
import { createLocalDataOwner, type LocalDataOwner } from '../adapters/local/localDataOwner';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import { createSyncedStores, type ProtectedStores } from '../state/protectedStores';
import { createSessionStore, sessionActions, type SessionState } from '../state/session';
import type { Store } from '../state/store';
import { TEST_USER } from './fakeCloud';
import { createFakeBrowser, type FakeBrowser, type FakeTab } from './fakeTabs';
import { createFakeStorage, type FakeStorage } from './fakeStorage';
import { createFakeSupabase, type FakeSupabase } from './fakeSupabase';

const WRITE_METHODS = new Set(['insert', 'upsert', 'update', 'delete', 'rpc']);

export interface TabbedTab {
  readonly name: string;
  readonly userId: string;
  readonly tab: FakeTab;
  readonly stores: ProtectedStores;
  readonly session: Store<SessionState>;
  readonly owner: LocalDataOwner;
  readonly online: { value: boolean };
  /** Requests this tab sent to the project (reads and writes). */
  calls: () => number;
  /** Write requests this tab sent to the project. */
  writes: () => number;
  /** Writes of this tab wait at the project until the returned function is called. */
  holdWrites: () => () => void;
  /**
   * From now on a write reaches the project but its answer never comes back, as when the page
   * dies just after the project committed. Returns nothing; `kill` is the usual next step.
   */
  loseResponses: () => void;
  /** The page freezes: it keeps its lock but does not answer messages. */
  freeze: () => void;
  /** The page crashes: its lock is freed, nothing it started returns, nothing more is sent. */
  kill: () => void;
}

export interface TabbedApp {
  readonly browser: FakeBrowser;
  readonly backend: FakeSupabase;
  readonly storage: FakeStorage;
  readonly factory: IDBFactory;
  open: (name: string, options?: TabOptions) => TabbedTab;
}

export interface TabOptions {
  readonly userId?: string;
  readonly online?: boolean;
  /** Pass false for no Web Locks (the fallback). */
  readonly locks?: boolean;
  readonly ackTimeoutMs?: number;
  readonly initialSync?: boolean;
}

function hangs(): unknown {
  const query: unknown = new Proxy(() => undefined, {
    get: (_t, prop) => (prop === 'then' ? () => undefined : () => query),
  });
  return query;
}

export function createTabbedApp(
  options: { readonly browser?: FakeBrowser; readonly backend?: FakeSupabase } = {},
): TabbedApp {
  const browser = options.browser ?? createFakeBrowser();
  const backend = options.backend ?? createFakeSupabase();
  const storage = createFakeStorage(backend);
  const factory = new IDBFactory();

  function open(name: string, tabOptions: TabOptions = {}): TabbedTab {
    const userId = tabOptions.userId ?? TEST_USER;
    const tab = browser.tab();
    const online = { value: tabOptions.online ?? true };
    const state = {
      dead: false,
      calls: 0,
      writes: 0,
      gate: null as Promise<void> | null,
      lose: false,
    };

    const wrap = (target: unknown, wrote: boolean): unknown =>
      new Proxy(target as object, {
        get(object, prop) {
          const value = Reflect.get(object, prop) as unknown;
          if (prop === 'then') {
            return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
              if (state.dead) return undefined;
              if (wrote) state.writes += 1;
              const gate = wrote ? state.gate : null;
              const run = (): unknown => {
                if (state.dead) return undefined;
                if (wrote && state.lose) {
                  void (value as typeof Promise.prototype.then).call(
                    object,
                    () => undefined,
                    () => undefined,
                  );
                  return undefined;
                }
                return (value as typeof Promise.prototype.then).call(object, resolve, reject);
              };
              return gate ? gate.then(run) : run();
            };
          }
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) =>
            wrap(
              (value as (...a: unknown[]) => unknown).apply(object, args),
              wrote || (typeof prop === 'string' && WRITE_METHODS.has(prop)),
            );
        },
      });

    const base = backend.client(userId);
    const client: CloudClient = {
      from: (table) => {
        state.calls += 1;
        return (state.dead ? hangs() : wrap(base.from(table), false)) as never;
      },
    };
    const cloud: CloudBackend = {
      forUser: (id, session) =>
        createCloudBackend({
          client,
          storage: storage.storage(id),
          keccak256: viemKeccak256,
          isOnline: () => online.value,
        }).forUser(id, session),
    };
    const session = createSessionStore(sessionActions.authenticated(userId));
    const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
    const stores = createSyncedStores(userId, cloud, owner, {
      sessionUserId: () => (state.dead ? null : userId),
      isOnline: () => online.value,
      ...(tabOptions.initialSync === undefined ? {} : { initialSync: tabOptions.initialSync }),
      tabs: {
        locks: tabOptions.locks === false ? null : tab.locks,
        openChannel: tab.openChannel,
        ...(tabOptions.ackTimeoutMs === undefined ? {} : { ackTimeoutMs: tabOptions.ackTimeoutMs }),
      },
    });
    return {
      name,
      userId,
      tab,
      stores,
      session,
      owner,
      online,
      calls: () => state.calls,
      writes: () => state.writes,
      holdWrites() {
        let open!: () => void;
        state.gate = new Promise<void>((resolve) => {
          open = resolve;
        });
        return () => {
          state.gate = null;
          open();
        };
      },
      loseResponses() {
        state.lose = true;
      },
      freeze: () => {
        tab.freeze();
      },
      kill() {
        state.dead = true;
        tab.kill();
      },
    };
  }

  return { browser, backend, storage, factory, open };
}
