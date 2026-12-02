import { describe, expect, it } from 'vitest';
import { routes } from '../routes';
import {
  denyProtectedGuard,
  matchRoute,
  resolveRoute,
  type RouteDef,
  type RouteGuard,
} from './match';

const allow: RouteGuard = () => ({ allow: true });
const View = () => Promise.resolve({ default: () => null });

describe('matchRoute', () => {
  it('matches every route in the table exactly', () => {
    for (const route of routes) {
      expect(matchRoute(routes, route.path)).toBe(route);
    }
  });

  it('ignores trailing slashes and rejects unknown paths', () => {
    expect(matchRoute(routes, '/login/')?.path).toBe('/login');
    expect(matchRoute(routes, '/app/')?.path).toBe('/app');
    expect(matchRoute(routes, '/nope')).toBeUndefined();
    expect(matchRoute(routes, '/app/explorer/extra')).toBeUndefined();
  });

  it('has seven public and nine protected routes', () => {
    const views = routes.filter((r) => 'access' in r);
    expect(views.filter((r) => r.access === 'public')).toHaveLength(7);
    expect(views.filter((r) => r.access === 'protected')).toHaveLength(9);
    expect(
      views.filter((r) => r.access === 'protected').every((r) => r.path.startsWith('/app')),
    ).toBe(true);
  });
});

describe('resolveRoute', () => {
  it('resolves public routes without a guard decision', () => {
    const result = resolveRoute(routes, { pathname: '/privacy', search: '' }, denyProtectedGuard);
    expect(result.kind).toBe('view');
  });

  it('reports unknown routes as not found', () => {
    expect(resolveRoute(routes, { pathname: '/missing', search: '' }, allow)).toEqual({
      kind: 'not-found',
    });
    expect(resolveRoute(routes, { pathname: '/app/missing', search: '' }, allow)).toEqual({
      kind: 'not-found',
    });
  });

  it('denies every protected path by default and redirects to login with next', () => {
    for (const route of routes.filter((r) => 'access' in r && r.access === 'protected')) {
      expect(
        resolveRoute(routes, { pathname: route.path, search: '' }, denyProtectedGuard),
      ).toEqual({
        kind: 'redirect',
        to: `/login?next=${encodeURIComponent(route.path)}`,
      });
    }
  });

  it('does not reveal whether an unknown /app path exists to a denied visitor', () => {
    expect(
      resolveRoute(routes, { pathname: '/app/secret', search: '' }, denyProtectedGuard).kind,
    ).toBe('redirect');
  });

  it('resolves protected views when an allow guard is injected', () => {
    const result = resolveRoute(routes, { pathname: '/app/explorer', search: '' }, allow);
    expect(result.kind).toBe('view');
  });

  it('follows redirect routes, including chains', () => {
    const table: RouteDef[] = [
      { path: '/old', redirectTo: '/older' },
      { path: '/older', redirectTo: '/new?x=1' },
      { path: '/new', access: 'public', title: 'New', load: View },
    ];
    expect(resolveRoute(table, { pathname: '/old', search: '' }, allow)).toEqual({
      kind: 'redirect',
      to: '/new?x=1',
    });
  });

  it('applies the guard to redirect targets', () => {
    const table: RouteDef[] = [{ path: '/go', redirectTo: '/app' }];
    expect(resolveRoute(table, { pathname: '/go', search: '' }, denyProtectedGuard)).toEqual({
      kind: 'redirect',
      to: '/login?next=%2Fapp',
    });
  });

  it('stops redirect loops', () => {
    const table: RouteDef[] = [
      { path: '/a', redirectTo: '/b' },
      { path: '/b', redirectTo: '/a' },
    ];
    expect(resolveRoute(table, { pathname: '/a', search: '' }, allow)).toEqual({
      kind: 'not-found',
    });
  });
});

describe('resolveRoute with a pending guard', () => {
  it('returns pending for protected and public paths alike, never a view', () => {
    const pending: RouteGuard = () => ({ allow: false, pending: true });
    expect(resolveRoute(routes, { pathname: '/app', search: '' }, pending)).toEqual({
      kind: 'pending',
    });
    expect(resolveRoute(routes, { pathname: '/reset-password', search: '' }, pending)).toEqual({
      kind: 'pending',
    });
  });
});
