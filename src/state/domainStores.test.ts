import { describe, expect, it } from 'vitest';
import type { ProvenanceEvent, Scenario, WorldSummary } from '../core/model';
import { createProvenanceStore, provenanceActions } from './provenance';
import { createScenarioStore, scenarioActions } from './scenario';
import { createSessionStore, sessionActions, sessionUserId } from './session';
import { createSyncStore, syncActions } from './sync';
import { createViewStore, viewActions } from './view';
import { createWalletStore, type WalletState } from './wallet';
import { createWorldStore, worldActions } from './world';

describe('session store', () => {
  it('defaults to unauthenticated and accepts an initial state', () => {
    expect(createSessionStore().getState()).toEqual({ status: 'unauthenticated' });
    expect(createSessionStore(sessionActions.initializing()).getState().status).toBe(
      'initializing',
    );
  });

  it('exposes userId only for authenticated states', () => {
    expect(sessionUserId(sessionActions.authenticated('u'))).toBe('u');
    expect(sessionUserId(sessionActions.authenticatedOffline('u'))).toBe('u');
    expect(sessionUserId(sessionActions.expired('u'))).toBeNull();
    expect(sessionUserId(sessionActions.unauthenticated())).toBeNull();
    expect(sessionUserId(sessionActions.initializing())).toBeNull();
    expect(sessionUserId(sessionActions.recovery())).toBeNull();
  });
});

describe('world store', () => {
  it('starts idle and applies actions', () => {
    const store = createWorldStore();
    expect(store.getState()).toEqual({
      worlds: [],
      activeWorldId: null,
      status: 'idle',
      selections: 0,
    });
    worldActions.setStatus(store, 'loading');
    expect(store.getState().status).toBe('loading');
    const summary = { id: 'w1' } as WorldSummary;
    worldActions.setWorlds(store, [{ summary, location: 'sample' }]);
    expect(store.getState().status).toBe('ready');
    expect(store.getState().worlds[0]?.location).toBe('sample');
    worldActions.setActiveWorld(store, 'w1');
    expect(store.getState().activeWorldId).toBe('w1');
  });

  it('counts each selection of a listed world, the selected one included, and ignores unlisted ids', () => {
    const store = createWorldStore();
    worldActions.setWorlds(store, [{ summary: { id: 'w1' } as WorldSummary, location: 'sample' }]);
    worldActions.selectWorld(store, 'w1');
    worldActions.selectWorld(store, 'w1');
    worldActions.selectWorld(store, 'nope');
    expect(store.getState()).toMatchObject({ activeWorldId: 'w1', selections: 2 });
  });

  it('mergeWorlds marks an idle store ready and keeps a loading or error status', () => {
    const item = { summary: { id: 'w1' } as WorldSummary, location: 'local-draft' as const };
    const idle = createWorldStore();
    worldActions.mergeWorlds(idle, [item]);
    expect(idle.getState().status).toBe('ready');
    for (const status of ['loading', 'error'] as const) {
      const store = createWorldStore();
      worldActions.setStatus(store, status);
      worldActions.mergeWorlds(store, [item]);
      expect(store.getState().status).toBe(status);
      expect(store.getState().worlds).toHaveLength(1);
    }
  });
});

describe('scenario store', () => {
  it('applies actions', () => {
    const store = createScenarioStore();
    expect(store.getState()).toEqual({
      scenarios: [],
      activeScenarioId: null,
      activeRun: null,
      saved: null,
    });
    scenarioActions.setScenarios(store, [{ id: 's1' } as Scenario]);
    scenarioActions.setActiveScenario(store, 's1');
    expect(store.getState().scenarios).toHaveLength(1);
    expect(store.getState().activeScenarioId).toBe('s1');
  });
});

describe('view store', () => {
  it('applies actions', () => {
    const store = createViewStore();
    expect(store.getState()).toEqual({ selectedEntityKey: null, searchQuery: '' });
    viewActions.selectEntity(store, 'e1');
    viewActions.setSearchQuery(store, 'abc');
    expect(store.getState()).toEqual({ selectedEntityKey: 'e1', searchQuery: 'abc' });
  });
});

describe('provenance store', () => {
  it('applies actions', () => {
    const store = createProvenanceStore();
    expect(store.getState().events).toEqual([]);
    provenanceActions.addEvent(store, { id: 'a' } as ProvenanceEvent);
    provenanceActions.addEvent(store, { id: 'b' } as ProvenanceEvent);
    expect(store.getState().events.map((e) => e.id)).toEqual(['a', 'b']);
    provenanceActions.setEvents(store, []);
    expect(store.getState().events).toEqual([]);
  });
});

const CONNECTED: WalletState = {
  status: 'connected',
  wallet: { id: 'w', name: 'Wallet', icon: null, rdns: null, source: 'eip6963' },
  address: '0xabc',
  chainId: 84532,
};

describe('wallet store', () => {
  it('starts disconnected and reset returns to it', () => {
    const store = createWalletStore();
    expect(store.getState()).toEqual({ status: 'disconnected' });
    store.setState(CONNECTED);
    expect(store.getState()).toEqual(CONNECTED);
    store.reset();
    expect(store.getState()).toEqual({ status: 'disconnected' });
  });

  it('reset drops the connection', () => {
    const store = createWalletStore();
    store.setState(CONNECTED);
    store.reset();
    expect(store.getState()).toEqual({ status: 'disconnected' });
  });
});

describe('sync store', () => {
  it('applies actions', () => {
    const store = createSyncStore();
    expect(store.getState()).toEqual({
      status: 'idle',
      pendingOperations: 0,
      attentionOperations: 0,
      lastSyncedAt: null,
      deletedInCloud: [],
      hold: null,
      integrity: [],
      operations: [],
    });
    syncActions.setStatus(store, 'offline');
    syncActions.setPendingOperations(store, 3);
    expect(store.getState()).toMatchObject({ status: 'offline', pendingOperations: 3 });
    syncActions.setSnapshot(store, {
      pendingOperations: 1,
      attentionOperations: 2,
      lastSyncedAt: 5,
      deletedInCloud: ['w'],
      operations: [],
    });
    expect(store.getState()).toEqual({
      status: 'offline',
      pendingOperations: 1,
      attentionOperations: 2,
      lastSyncedAt: 5,
      deletedInCloud: ['w'],
      hold: null,
      integrity: [],
      operations: [],
    });
    syncActions.setHold(store, 'auth_required');
    expect(store.getState().hold).toBe('auth_required');
  });
});
