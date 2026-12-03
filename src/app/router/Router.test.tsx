// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
} from '../../state';
import { routes } from '../routes';
import { navigate } from './history';
import type { RouteDef, RouteGuard } from './match';
import { Router } from './Router';

const allow: RouteGuard = () => ({ allow: true });

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

describe('Router', () => {
  it('renders a direct public path', async () => {
    window.history.replaceState(null, '', '/privacy');
    render(<Router routes={routes} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy notice' })).toBeTruthy();
    expect(document.title).toBe('Privacy notice | Data World');
  });

  it('shows not found for unknown paths', async () => {
    window.history.replaceState(null, '', '/unknown');
    render(<Router routes={routes} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  });

  it('redirects anonymous visitors from protected paths and never renders the protected view', async () => {
    window.history.replaceState(null, '', '/app/explorer?world=1');
    render(<Router routes={routes} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
    expect(window.location.search).toBe(`?next=${encodeURIComponent('/app/explorer?world=1')}`);
    expect(screen.queryByRole('navigation', { name: 'Application' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Explorer' })).toBeNull();
  });

  it('applies redirect routes with history replace', async () => {
    const table: RouteDef[] = [{ path: '/old', redirectTo: '/login' }, ...routes];
    window.history.replaceState(null, '', '/old');
    const before = window.history.length;
    render(<Router routes={table} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
    expect(window.history.length).toBe(before);
  });

  it('loads views lazily, only when visited', async () => {
    const loadHome = vi.fn(() => import('../public/Landing'));
    const loadOther = vi.fn(() => import('../public/Login'));
    const table: RouteDef[] = [
      { path: '/', access: 'public', title: 'Home', load: loadHome },
      { path: '/other', access: 'public', title: 'Other', load: loadOther },
    ];
    render(<Router routes={table} />);
    await screen.findByRole('heading', { level: 1, name: 'Data World' });
    expect(loadHome).toHaveBeenCalledTimes(1);
    expect(loadOther).not.toHaveBeenCalled();
    act(() => {
      navigate('/other');
    });
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    expect(loadOther).toHaveBeenCalledTimes(1);
  });

  it('supports link navigation and browser back and forward', async () => {
    const user = userEvent.setup();
    render(<Router routes={routes} />);
    await screen.findByRole('heading', { level: 1, name: 'Data World' });
    await user.click(screen.getByRole('link', { name: 'Log in' }));
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    expect(window.location.pathname).toBe('/login');

    await user.click(screen.getByRole('link', { name: 'Register' }));
    await screen.findByRole('heading', { level: 1, name: 'Create an account' });

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Log in');
    });
    act(() => {
      window.history.forward();
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Create an account');
    });
  });

  it('resolves protected views to the right view with an allow guard', async () => {
    window.history.replaceState(null, '', '/app/backup');
    // The Backup view reads the signed-in user's stores, so it needs a session to mount.
    render(
      <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
        <ProtectedStoresProvider>
          <ProtectedStoresGate>
            <Router routes={routes} guard={allow} />
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Backup & Data' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Application' })).toBeTruthy();
  });
});
