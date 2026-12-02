import { createContext, useContext, type ReactNode } from 'react';
import { ok } from '../../core/result';
import type { AuthResult, LogoutScope } from '../../services/auth';

export type LogoutAction = (scope: LogoutScope) => Promise<AuthResult<void>>;

/** Without a provider there is no session to end, so logging out succeeds and changes nothing. */
const LogoutContext = createContext<LogoutAction>(() => Promise.resolve(ok(undefined)));

/** Gives the logout controls the page's logout (the session controller plus tab broadcast). */
export function LogoutProvider({
  logout,
  children,
}: {
  logout?: LogoutAction;
  children: ReactNode;
}) {
  const inherited = useContext(LogoutContext);
  return <LogoutContext value={logout ?? inherited}>{children}</LogoutContext>;
}

export function useLogout(): LogoutAction {
  return useContext(LogoutContext);
}
