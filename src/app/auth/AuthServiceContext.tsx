import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { AuthService } from '../../services/auth';
import { clearHandoff } from './pendingEmail';
import { createUnavailableAuthService } from './unavailableAuthService';

/** Default for views rendered without a provider: reports the cloud as unavailable. */
const AuthServiceContext = createContext<AuthService>(createUnavailableAuthService());

/**
 * Gives public views the page's AuthService. Production passes the service the session
 * controller uses. Tests pass a double. Without one the views get the unavailable service, which
 * never makes a request.
 */
export function AuthServiceProvider({
  auth,
  children,
}: {
  auth?: AuthService;
  children: ReactNode;
}) {
  const inherited = useContext(AuthServiceContext);
  const service = auth ?? inherited;
  // A new session or a logout ends the flow, so the next person never sees the previous address.
  useEffect(
    () =>
      service.onChange((event) => {
        if (event.type === 'signed_in' || event.type === 'signed_out') clearHandoff();
      }),
    [service],
  );
  return <AuthServiceContext value={service}>{children}</AuthServiceContext>;
}

export function useAuthService(): AuthService {
  return useContext(AuthServiceContext);
}
