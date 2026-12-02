import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';
import { AppShell } from '../shell/AppShell';
import { navigate, useLocation } from './history';
import { denyProtectedGuard, resolveRoute, type RouteDef, type RouteGuard } from './match';
import { NotFound } from './NotFound';

type Views = ReadonlyMap<RouteDef, LazyExoticComponent<ComponentType>>;

function buildViews(routes: readonly RouteDef[]): Views {
  const views = new Map<RouteDef, LazyExoticComponent<ComponentType>>();
  for (const route of routes) {
    if ('load' in route) {
      views.set(route, lazy(route.load));
    }
  }
  return views;
}

interface RouterProps {
  routes: readonly RouteDef[];
  /** Defaults to the deny-by-default guard. `AuthGate` injects the session aware guard. */
  guard?: RouteGuard;
  /** Wraps the content of protected views, so protected stores exist only below it. */
  protectedBoundary?: ComponentType<{ children: ReactNode }>;
}

export function Router({ routes, guard = denyProtectedGuard, protectedBoundary }: RouterProps) {
  const location = useLocation();
  const views = useMemo(() => buildViews(routes), [routes]);
  const resolution = useMemo(
    () => resolveRoute(routes, location, guard),
    [routes, location, guard],
  );

  useEffect(() => {
    if (resolution.kind === 'redirect') {
      navigate(resolution.to, { replace: true });
    }
  }, [resolution]);

  const title =
    resolution.kind === 'view'
      ? resolution.route.title
      : resolution.kind === 'not-found'
        ? 'Page not found'
        : null;
  useEffect(() => {
    if (title) {
      document.title = `${title} | Data World`;
    }
  }, [title]);

  if (resolution.kind === 'redirect') {
    return null;
  }
  if (resolution.kind === 'pending') {
    // Neutral: no protected view is rendered or loaded while the session is being read.
    return (
      <AppShell variant="public" routeKey={location.pathname}>
        <p role="status">Checking your session</p>
      </AppShell>
    );
  }
  if (resolution.kind === 'not-found') {
    return (
      <AppShell variant="public" routeKey={location.pathname}>
        <NotFound />
      </AppShell>
    );
  }
  const View = views.get(resolution.route);
  if (!View) {
    return null;
  }
  const content = (
    <Suspense fallback={<p role="status">Loading</p>}>
      {/* The lazy components are created once per route table (useMemo above), so identity is stable. */}
      {/* eslint-disable-next-line react-hooks/static-components */}
      <View />
    </Suspense>
  );
  const Boundary = protectedBoundary;
  const isProtected = resolution.route.access === 'protected';
  return (
    <AppShell variant={isProtected ? 'app' : 'public'} routeKey={location.pathname}>
      {isProtected && Boundary ? <Boundary>{content}</Boundary> : content}
    </AppShell>
  );
}
