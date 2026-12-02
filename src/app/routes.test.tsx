// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
} from '../state';
import { routes } from './routes';
import { Router } from './router/Router';
import type { RouteGuard } from './router/match';

const allow: RouteGuard = () => ({ allow: true });
afterEach(cleanup);

const expected: Record<string, string> = {
  '/': 'Data World',
  '/register': 'Create an account',
  '/verify-email': 'Verify your email',
  '/login': 'Log in',
  '/forgot-password': 'Forgot your password',
  '/reset-password': 'Reset your password',
  '/privacy': 'Privacy notice',
  '/app': 'Dashboard',
  '/app/explorer': 'Explorer',
  '/app/import': 'Import',
  '/app/scenarios': 'Scenario Lab',
  '/app/reports': 'Reports',
  '/app/provenance': 'Provenance',
  '/app/verify': 'Verify',
  '/app/backup': 'Backup & Data',
  '/app/account': 'Account',
};

describe('route stubs', () => {
  it('covers every route in the table', () => {
    expect(Object.keys(expected).sort()).toEqual(routes.map((r) => r.path).sort());
  });

  it.each(Object.entries(expected))('renders %s with heading "%s"', async (path, heading) => {
    window.history.replaceState(null, '', path);
    // Protected views read the protected stores, so the table is rendered the way AuthGate does.
    render(
      <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
        <ProtectedStoresProvider>
          <Router
            routes={routes}
            guard={allow}
            protectedBoundary={({ children }) => (
              <ProtectedStoresGate>{children}</ProtectedStoresGate>
            )}
          />
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('main')).toBeTruthy();
    const isProtected = path.startsWith('/app');
    expect(screen.queryByRole('navigation', { name: 'Application' }) !== null).toBe(isProtected);
  });
});
