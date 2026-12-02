import type { ComponentType } from 'react';

export type Access = 'public' | 'protected';

export interface ViewRoute {
  path: string;
  access: Access;
  title: string;
  /** Lazy view loader. Protected views must be reached only through dynamic import(). */
  load: () => Promise<{ default: ComponentType }>;
}

export interface RedirectRoute {
  path: string;
  redirectTo: string;
}

export type RouteDef = ViewRoute | RedirectRoute;

export interface Location {
  pathname: string;
  search: string;
}

/**
 * `pending` means the session is still being read: nothing is shown, nothing is loaded and no
 * redirect happens until the verdict changes.
 */
export type GuardResult =
  { allow: true } | { allow: false; redirectTo: string } | { allow: false; pending: true };

/** Decides whether a path may be shown. Called for every path, public and protected. */
export type RouteGuard = (location: Location) => GuardResult;

export type Resolution =
  | { kind: 'view'; route: ViewRoute }
  | { kind: 'redirect'; to: string }
  | { kind: 'pending' }
  | { kind: 'not-found' };

const MAX_REDIRECTS = 5;

export function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

export function isProtectedPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  return path === '/app' || path.startsWith('/app/');
}

export function matchRoute(routes: readonly RouteDef[], pathname: string): RouteDef | undefined {
  const path = normalizePath(pathname);
  return routes.find((route) => route.path === path);
}

export function parseHref(href: string): Location {
  const queryStart = href.indexOf('?');
  return queryStart === -1
    ? { pathname: href, search: '' }
    : { pathname: href.slice(0, queryStart), search: href.slice(queryStart) };
}

/**
 * Deny-by-default guard used when no session aware guard is injected. It denies every protected
 * path and sends the visitor to `/login?next=<path>`. The session aware guard is `AuthGate`.
 * There is deliberately no flag, environment variable or demo mode that allows access.
 */
export const denyProtectedGuard: RouteGuard = (location) =>
  isProtectedPath(location.pathname)
    ? {
        allow: false,
        redirectTo: `/login?next=${encodeURIComponent(normalizePath(location.pathname) + location.search)}`,
      }
    : { allow: true };

export function resolveRoute(
  routes: readonly RouteDef[],
  location: Location,
  guard: RouteGuard,
): Resolution {
  let current = location;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const verdict = guard(current);
    if (!verdict.allow) {
      return 'pending' in verdict
        ? { kind: 'pending' }
        : { kind: 'redirect', to: verdict.redirectTo };
    }
    const route = matchRoute(routes, current.pathname);
    if (!route) {
      return { kind: 'not-found' };
    }
    if ('redirectTo' in route) {
      const next = parseHref(route.redirectTo);
      if (hop === MAX_REDIRECTS) {
        return { kind: 'not-found' };
      }
      current = next;
      continue;
    }
    return hop === 0
      ? { kind: 'view', route }
      : { kind: 'redirect', to: current.pathname + current.search };
  }
  return { kind: 'not-found' };
}
