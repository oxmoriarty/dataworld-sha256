// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalDataOwner } from '../../adapters/local/localDataOwner';
import type { WorldSummary } from '../../core/model';
import type { LocalDataService } from '../../services/localData';
import { inertLocalData } from '../../services/localData';
import {
  createSessionStore,
  ProtectedStoresProvider,
  scenarioActions,
  sessionActions,
  SessionStoreProvider,
  useOptionalProtectedStores,
  worldActions,
  type ProtectedStores,
  type SessionState,
} from '../../state';
import { makeWorld } from '../../testing/repository-contract';
import { LocalDataProvider } from '../auth/LocalDataContext';
import { AppShell } from './AppShell';

afterEach(cleanup);

const NOTICE = 'Local data on this device was cleared in another tab.';

function Probe({ onBundle }: { onBundle: (b: ProtectedStores | null) => void }) {
  onBundle(useOptionalProtectedStores());
  return null;
}

function tab(factory: IDBFactory, state: SessionState, localData?: LocalDataService) {
  const session = createSessionStore(state);
  const userId = 'userId' in state ? state.userId : 'A';
  const owner = createLocalDataOwner({ session, factory: () => factory, isOnline: () => true });
  owner.start();
  const service = localData ?? owner;
  let bundle: ProtectedStores | null = null;
  const view = render(
    <SessionStoreProvider store={session}>
      <ProtectedStoresProvider localData={service}>
        <LocalDataProvider localData={service}>
          <Probe
            onBundle={(b) => {
              bundle = b;
            }}
          />
          <AppShell variant="app">
            <h1>Page</h1>
          </AppShell>
        </LocalDataProvider>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  return { owner, session, userId, view, bundle: () => bundle };
}

/** Puts a world, a selection and an active run into the in-memory stores. */
function fill(bundle: ProtectedStores | null) {
  if (!bundle) throw new Error('no bundle');
  const summary: WorldSummary = { id: 'w1', name: 'Draft' } as WorldSummary;
  act(() => {
    worldActions.addWorld(bundle.world, summary, 'local-draft');
    scenarioActions.setActiveRun(bundle.scenario, {
      worldId: 'w1',
      worldRevision: 1,
      disrupted: [],
      flowTypes: [],
      result: {} as never,
    });
  });
  expect(bundle.world.getState().activeWorldId).toBe('w1');
}

describe('local data cleared in another tab', () => {
  it('resets the stores, shows an accessible dismissible notice, and refuses a layout write for the gone world', async () => {
    const factory = new IDBFactory();
    const b = tab(factory, sessionActions.authenticated('A'));
    const other = createLocalDataOwner({
      session: createSessionStore(sessionActions.authenticated('A')),
      factory: () => factory,
      isOnline: () => true,
    });
    await b.bundle()?.repositories.worlds.createWorld(makeWorld());
    await b.owner.open('A');
    const old = b.bundle();
    fill(old);
    expect(screen.queryByText(NOTICE)).toBeNull();
    // The live region is mounted before the message, so the insertion is announced.
    const region = screen
      .getAllByRole('status')
      .find((el) => el.getAttribute('aria-live') === 'polite');
    expect(region?.textContent).toBe('');

    await other.purge('A');
    const notice = await screen.findByText(NOTICE);
    expect(notice.closest('[role="status"]')).toBe(region);
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.contains(screen.getByRole('button', { name: 'Dismiss' }))).toBe(false);

    const fresh = b.bundle();
    expect(fresh).not.toBe(old);
    expect(fresh?.world.getState().worlds).toEqual([]);
    expect(fresh?.world.getState().activeWorldId).toBeNull();
    expect(fresh?.scenario.getState().activeRun).toBeNull();
    // A layout save queued on the old bundle before the reset is refused and creates nothing.
    const late = await old?.repositories.layouts.applyLayout('world-1', {}, 0);
    expect(late).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
    expect(await old?.repositories.layouts.resetLayout('world-1', 0)).toMatchObject({
      ok: false,
      error: { kind: 'unavailable' },
    });
    expect((await factory.databases()).map((d) => d.name)).toEqual([]);

    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(NOTICE)).toBeNull();
    // Focus moves to the main landmark instead of falling to body, and the region stays mounted.
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(region?.isConnected).toBe(true);
    expect(region?.textContent).toBe('');
  });

  it('does nothing for another user, and does not show the notice after sign-out', async () => {
    let emit: (userId: string) => void = () => undefined;
    const stub: LocalDataService = {
      ...inertLocalData,
      onClearedElsewhere: (listener) => {
        emit = listener;
        return () => undefined;
      },
    };
    const b = tab(new IDBFactory(), sessionActions.authenticated('A'), stub);
    const before = b.bundle();
    fill(before);
    act(() => {
      emit('B');
    });
    expect(b.bundle()).toBe(before);
    expect(screen.queryByText(NOTICE)).toBeNull();

    act(() => {
      emit('A');
    });
    await screen.findByText(NOTICE);
    // Signing out (the cross-tab signal) takes precedence: the notice goes with the session.
    act(() => {
      b.session.setState(sessionActions.unauthenticated());
    });
    await waitFor(() => {
      expect(screen.queryByText(NOTICE)).toBeNull();
    });
    act(() => {
      emit('A');
    });
    expect(screen.queryByText(NOTICE)).toBeNull();
    // Signing in again as the same user starts without it.
    act(() => {
      b.session.setState(sessionActions.authenticated('A'));
    });
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
