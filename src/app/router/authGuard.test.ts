import { describe, expect, it } from 'vitest';
import { sessionActions, type SessionState } from '../../state/session';
import { createAuthGuard } from './authGuard';

const states: Record<string, SessionState> = {
  initializing: sessionActions.initializing(),
  unauthenticated: sessionActions.unauthenticated(),
  authenticated: sessionActions.authenticated('u1'),
  'authenticated-offline': sessionActions.authenticatedOffline('u1'),
  expired: sessionActions.expired('u1'),
  recovery: sessionActions.recovery(),
};

const at = (state: string, pathname: string, search = '') =>
  createAuthGuard(states[state] ?? sessionActions.unauthenticated())({ pathname, search });

describe('createAuthGuard on protected paths', () => {
  it.each(['authenticated', 'authenticated-offline'])('allows %s', (state) => {
    expect(at(state, '/app')).toEqual({ allow: true });
    expect(at(state, '/app/explorer', '?x=1')).toEqual({ allow: true });
  });

  it('waits while initializing, with no redirect', () => {
    expect(at('initializing', '/app/explorer')).toEqual({ allow: false, pending: true });
  });

  it('sends unauthenticated visitors to login with the sanitised path', () => {
    expect(at('unauthenticated', '/app/explorer', '?world=1')).toEqual({
      allow: false,
      redirectTo: `/login?next=${encodeURIComponent('/app/explorer?world=1')}`,
    });
    expect(at('unauthenticated', '/app/')).toEqual({
      allow: false,
      redirectTo: `/login?next=${encodeURIComponent('/app')}`,
    });
  });

  it('gives an expired session no access and keeps the return path', () => {
    expect(at('expired', '/app/reports')).toEqual({
      allow: false,
      redirectTo: `/login?reason=expired&next=${encodeURIComponent('/app/reports')}`,
    });
  });

  it('sends recovery sessions to the reset page, never to the workspace', () => {
    expect(at('recovery', '/app/explorer')).toEqual({
      allow: false,
      redirectTo: '/reset-password',
    });
  });
});

describe('createAuthGuard on public paths', () => {
  it.each(['/login', '/register', '/verify-email', '/forgot-password'])(
    'redirects signed-in users away from %s',
    (path) => {
      for (const state of ['authenticated', 'authenticated-offline']) {
        expect(at(state, path)).toEqual({ allow: false, redirectTo: '/app' });
        expect(at(state, path, `?next=${encodeURIComponent('/app/explorer?x=1')}`)).toEqual({
          allow: false,
          redirectTo: '/app/explorer?x=1',
        });
      }
    },
  );

  it.each(['https://evil.example', '//evil', '/\\evil', '%2F%2Fevil', '/login'])(
    'ignores an unsafe next (%s) for signed-in users',
    (next) => {
      const result = at('authenticated', '/login', `?next=${encodeURIComponent(next)}`);
      expect(result).toEqual({ allow: false, redirectTo: '/app' });
      expect(at('authenticated', '/login', `?next=${next}`)).toEqual({
        allow: false,
        redirectTo: '/app',
      });
    },
  );

  it.each(['/login', '/register', '/verify-email', '/forgot-password'])(
    'waits on %s while initializing',
    (path) => {
      expect(at('initializing', path)).toEqual({ allow: false, pending: true });
      expect(at('initializing', path, '?next=%2Fapp')).toEqual({ allow: false, pending: true });
    },
  );

  it.each(['unauthenticated', 'expired', 'recovery'])('shows login to %s', (state) => {
    expect(at(state, '/login')).toEqual({ allow: true });
    expect(at(state, '/register')).toEqual({ allow: true });
  });

  it('keeps / and /privacy public for every state', () => {
    for (const state of Object.keys(states)) {
      expect(at(state, '/')).toEqual({ allow: true });
      expect(at(state, '/privacy')).toEqual({ allow: true });
    }
  });

  it('opens /reset-password only in recovery', () => {
    expect(at('recovery', '/reset-password')).toEqual({ allow: true });
    expect(at('initializing', '/reset-password')).toEqual({ allow: false, pending: true });
    expect(at('unauthenticated', '/reset-password')).toEqual({
      allow: false,
      redirectTo: '/login',
    });
    expect(at('expired', '/reset-password')).toEqual({ allow: false, redirectTo: '/login' });
    expect(at('authenticated', '/reset-password')).toEqual({ allow: false, redirectTo: '/app' });
  });
});
