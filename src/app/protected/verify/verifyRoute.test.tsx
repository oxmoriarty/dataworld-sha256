// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  type SessionState,
} from '../../../state';
import { AuthGate } from '../../AuthGate';
import type { RouteDef } from '../../router/match';
import { routes as realRoutes } from '../../routes';

function setup(initial: SessionState) {
  const load = vi.fn(() => import('../Verify'));
  const table: RouteDef[] = realRoutes.map((route) =>
    'path' in route && route.path === '/app/verify' && 'load' in route ? { ...route, load } : route,
  );
  window.history.replaceState(null, '', '/app/verify');
  render(
    <SessionStoreProvider store={createSessionStore(initial)}>
      <ProtectedStoresProvider>
        <AuthGate routes={table} />
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  return { load };
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

describe('/app/verify is a protected route', () => {
  it('an unauthenticated visit redirects to login and never loads the verifier', async () => {
    const { load } = setup(sessionActions.unauthenticated());
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe(
      `/login?next=${encodeURIComponent('/app/verify')}`,
    );
    expect(screen.queryByLabelText('Verification bundle file')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('an expired session redirects to login too', async () => {
    const { load } = setup(sessionActions.expired('u1'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });

  it('a signed-in user gets the verifier, whoever exported the bundle', async () => {
    setup(sessionActions.authenticated('u1'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Verify' })).toBeTruthy();
    expect(screen.getByLabelText('Verification bundle file')).toBeTruthy();
  });
});
