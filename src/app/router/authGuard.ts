import type { SessionState } from '../../state/session';
import { isProtectedPath, normalizePath, type RouteGuard } from './match';
import { readNext, sanitizeNext } from './safeNext';

/** Pages for visitors without a session. Signed-in users are sent on to the app. */
const SIGNED_OUT_ONLY_PAGES: ReadonlySet<string> = new Set([
  '/login',
  '/register',
  '/verify-email',
  '/forgot-password',
]);

function loginRedirect(path: string, search: string, expired: boolean): string {
  const next = sanitizeNext(path + search);
  const params = new URLSearchParams();
  if (expired) params.set('reason', 'expired');
  if (next) params.set('next', next);
  const query = params.toString();
  return query === '' ? '/login' : `/login?${query}`;
}

/**
 * The route decision for one session state (R-13.2). Pure, so every state is unit tested.
 *
 * - Protected paths: only `authenticated` and `authenticated-offline` pass. `initializing`
 *   waits, `unauthenticated` and `expired` go to login, `recovery` goes to the reset page.
 * - Login, register, verify and forgot-password wait while `initializing` and send a signed-in
 *   user on to a sanitised `next` or `/app`.
 * - `/reset-password` shows the form in `recovery`, explains a dead link without a session, and
 *   sends signed-in users to `/app`.
 * - Everything else is public for everyone.
 */
export function createAuthGuard(state: SessionState): RouteGuard {
  const signedIn = state.status === 'authenticated' || state.status === 'authenticated-offline';
  return (location) => {
    const path = normalizePath(location.pathname);

    if (isProtectedPath(path)) {
      switch (state.status) {
        case 'authenticated':
        case 'authenticated-offline':
          return { allow: true };
        case 'initializing':
          return { allow: false, pending: true };
        case 'unauthenticated':
          return { allow: false, redirectTo: loginRedirect(path, location.search, false) };
        case 'expired':
          return { allow: false, redirectTo: loginRedirect(path, location.search, true) };
        case 'recovery':
          return { allow: false, redirectTo: '/reset-password' };
      }
    }

    if (SIGNED_OUT_ONLY_PAGES.has(path)) {
      // While the first session read is pending a signed-in user must never see these pages
      // before the redirect, so they wait like protected pages do.
      if (state.status === 'initializing') return { allow: false, pending: true };
      if (signedIn) return { allow: false, redirectTo: readNext(location.search) ?? '/app' };
    }

    if (path === '/reset-password') {
      if (state.status === 'recovery') return { allow: true };
      if (state.status === 'initializing') return { allow: false, pending: true };
      // Without a session the page itself explains an expired, invalid or reused link (R-13.7).
      if (state.status === 'unauthenticated' || state.status === 'expired') return { allow: true };
      return { allow: false, redirectTo: '/app' };
    }

    return { allow: true };
  };
}
