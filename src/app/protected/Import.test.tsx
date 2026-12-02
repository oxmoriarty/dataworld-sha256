// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  useProtectedStores,
  type ProtectedStores,
  type SessionState,
  type Store,
} from '../../state';
import { AuthGate } from '../AuthGate';
import type { RouteDef } from '../router/match';
import { routes as realRoutes } from '../routes';

function setup(initial: SessionState) {
  const load = vi.fn(() => import('./Import'));
  const table: RouteDef[] = realRoutes.map((route) =>
    'path' in route && route.path === '/app/import' && 'load' in route ? { ...route, load } : route,
  );
  window.history.replaceState(null, '', '/app/import');
  const store: Store<SessionState> = createSessionStore(initial);
  render(
    <SessionStoreProvider store={store}>
      <ProtectedStoresProvider>
        <AuthGate routes={table} />
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  return { store, load };
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

describe('Import route', () => {
  it.each([
    ['unauthenticated', sessionActions.unauthenticated()],
    ['expired', sessionActions.expired('u1')],
  ])('denies %s visitors and never loads the import view', async (_name, state) => {
    const { load } = setup(state);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
    expect(screen.queryByLabelText('Entities file (CSV)')).toBeNull();
    expect(screen.queryByRole('radio', { name: /Mode A/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Load sample/ })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('shows the importer to an authenticated session, wired to the protected bundle repository', async () => {
    setup(sessionActions.authenticated('u1'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Import' })).toBeTruthy();
    expect(screen.getByLabelText('Entities file (CSV)')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Load sample \(synthetic data\)/ })).toBeTruthy();
    expect(screen.queryByText('Placeholder view. Not implemented yet.')).toBeNull();
  });

  it('drops the importer when the session ends', async () => {
    const { store } = setup(sessionActions.authenticated('u1'));
    await screen.findByRole('heading', { level: 1, name: 'Import' });
    act(() => {
      store.setState(sessionActions.unauthenticated());
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(screen.queryByLabelText('Entities file (CSV)')).toBeNull();
  });
});

describe('protected bundle repositories', () => {
  it('gives each signed-in user their own in-memory repositories', async () => {
    let captured: ProtectedStores | null = null;
    function Probe() {
      captured = useProtectedStores();
      return null;
    }
    const store = createSessionStore(sessionActions.authenticated('u1'));
    const { ProtectedStoresGate } = await import('../../state');
    render(
      <SessionStoreProvider store={store}>
        <ProtectedStoresProvider>
          <ProtectedStoresGate>
            <Probe />
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    const first = captured as ProtectedStores | null;
    expect(first?.repositories.worlds).toBeTruthy();
    act(() => {
      store.setState(sessionActions.authenticated('u2'));
    });
    const second = captured as ProtectedStores | null;
    expect(second?.userId).toBe('u2');
    expect(second?.repositories).not.toBe(first?.repositories);
  });
});
