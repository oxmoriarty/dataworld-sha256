import { useMemo, type ReactNode } from 'react';
import { ProtectedStoresGate, useSessionStore, useStoreSelector } from '../state';
import { createAuthGuard } from './router/authGuard';
import type { RouteDef } from './router/match';
import { Router } from './router/Router';

function ProtectedBoundary({ children }: { children: ReactNode }) {
  return (
    <ProtectedStoresGate fallback={<p role="status">Loading</p>}>{children}</ProtectedStoresGate>
  );
}

/**
 * Route guard bound to the session store (R-13.2). Protected views are created only after the
 * guard allows them, and protected stores exist only below `ProtectedStoresGate`. The guard is
 * rebuilt on every session change, so signing out on a protected page leaves it.
 */
export function AuthGate({ routes }: { routes: readonly RouteDef[] }) {
  const session = useStoreSelector(useSessionStore(), (state) => state);
  const guard = useMemo(() => createAuthGuard(session), [session]);
  return <Router routes={routes} guard={guard} protectedBoundary={ProtectedBoundary} />;
}
