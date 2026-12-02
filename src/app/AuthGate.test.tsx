// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  type SessionState,
  type Store,
} from '../state';
import { AuthGate } from './AuthGate';
import type { RouteDef } from './router/match';
import { routes as realRoutes } from './routes';

function protectedLoader() {
  return vi.fn(() => import('./protected/Dashboard'));
}

function setup(initial: SessionState, path: string) {
  const load = protectedLoader();
  const table: RouteDef[] = realRoutes.map((route) =>
    'path' in route && route.path === '/app' && 'load' in route ? { ...route, load } : route,
  );
  window.history.replaceState(null, '', path);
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

const appNav = () => screen.queryByRole('navigation', { name: 'Application' });

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

describe('AuthGate', () => {
  it('initializing: shows a neutral status and never loads the protected view', async () => {
    const { load } = setup(sessionActions.initializing(), '/app');
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      'Checking your session',
    );
    expect(window.location.pathname).toBe('/app');
    expect(appNav()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('unauthenticated: redirects to login and never loads the protected view', async () => {
    const { load } = setup(sessionActions.unauthenticated(), '/app');
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe(
      `/login?next=${encodeURIComponent('/app')}`,
    );
    expect(appNav()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('expired: redirects to login with the expired reason and loads nothing', async () => {
    const { load } = setup(sessionActions.expired('u1'), '/app');
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.search).toBe(`?reason=expired&next=${encodeURIComponent('/app')}`);
    expect(appNav()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('recovery: goes to the reset page and loads nothing', async () => {
    const { load } = setup(sessionActions.recovery(), '/app');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Reset your password' }),
    ).toBeTruthy();
    expect(window.location.pathname).toBe('/reset-password');
    expect(appNav()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it.each([
    ['authenticated', sessionActions.authenticated('u1')],
    ['authenticated-offline', sessionActions.authenticatedOffline('u1')],
  ])('%s: loads and shows the protected view in the app shell', async (_name, state) => {
    const { load } = setup(state, '/app');
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
    expect(appNav()).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('leaves the pending state for the app once the session reads as authenticated', async () => {
    const { store, load } = setup(sessionActions.initializing(), '/app');
    await screen.findByRole('status');
    expect(load).not.toHaveBeenCalled();
    act(() => {
      store.setState(sessionActions.authenticated('u1'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
  });

  it('leaves the pending state for login when the read ends without a session', async () => {
    const { store, load } = setup(sessionActions.initializing(), '/app/explorer');
    await screen.findByRole('status');
    act(() => {
      store.setState(sessionActions.unauthenticated());
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.search).toBe(`?next=${encodeURIComponent('/app/explorer')}`);
    expect(load).not.toHaveBeenCalled();
  });

  it('logout while on a protected page leaves it and removes the app UI', async () => {
    const { store } = setup(sessionActions.authenticated('u1'), '/app');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    act(() => {
      store.setState(sessionActions.unauthenticated());
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(appNav()).toBeNull();
  });

  it('signed-in visitors on /login go to a safe next, or /app for an unsafe one', async () => {
    setup(sessionActions.authenticated('u1'), `/login?next=${encodeURIComponent('/app')}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
    cleanup();
    setup(sessionActions.authenticated('u1'), '/login?next=https://evil.example');
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
    expect(window.location.pathname).toBe('/app');
    cleanup();
    setup(sessionActions.authenticated('u1'), '/register?next=//evil');
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
    expect(window.location.origin).toBe('http://localhost:3000');
  });

  it('honours a safe next after the session changes on the login page', async () => {
    const { store } = setup(
      sessionActions.unauthenticated(),
      `/login?next=${encodeURIComponent('/app')}`,
    );
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    act(() => {
      store.setState(sessionActions.authenticated('u1'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
    expect(window.location.pathname).toBe('/app');
  });
  describe('/reset-password through the guard', () => {
    const dead = 'This link is no longer valid';

    it.each([
      [
        'unauthenticated, error in hash',
        sessionActions.unauthenticated(),
        '/reset-password#error=access_denied&error_code=otp_expired',
      ],
      [
        'unauthenticated, error in query',
        sessionActions.unauthenticated(),
        '/reset-password?error_code=otp_expired',
      ],
      ['unauthenticated, no marker', sessionActions.unauthenticated(), '/reset-password'],
      ['expired session', sessionActions.expired('u1'), '/reset-password#error_code=otp_expired'],
    ])('%s: stays on the page and explains the dead link', async (_name, state, path) => {
      setup(state, path);
      expect(await screen.findByRole('heading', { level: 2, name: dead })).toBeTruthy();
      expect(window.location.pathname).toBe('/reset-password');
      expect(screen.queryByLabelText('New password')).toBeNull();
      expect(screen.getByRole('link', { name: 'Request a new email' })).toBeTruthy();
    });

    it('hash error survives from first load to render', async () => {
      setup(sessionActions.unauthenticated(), '/reset-password#error_code=otp_expired');
      await screen.findByRole('heading', { level: 2, name: dead });
      expect(window.location.hash).toBe('#error_code=otp_expired');
    });

    it('recovery with a valid link shows the form', async () => {
      setup(sessionActions.recovery(), '/reset-password');
      expect(await screen.findByLabelText('New password')).toBeTruthy();
    });

    it('signed-in users are sent to the app', async () => {
      setup(sessionActions.authenticated('u1'), '/reset-password');
      expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeTruthy();
    });
  });
});
