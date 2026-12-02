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

export type CompleteResetAction = (newPassword: string) => Promise<AuthResult<void>>;

/**
 * The session controller's password reset, which sets the password and then moves the session
 * state. Null without a provider: the reset view then calls the AuthService directly.
 */
const CompleteResetContext = createContext<CompleteResetAction | null>(null);

export function CompleteResetProvider({
  completeReset,
  children,
}: {
  completeReset?: CompleteResetAction;
  children: ReactNode;
}) {
  const inherited = useContext(CompleteResetContext);
  return <CompleteResetContext value={completeReset ?? inherited}>{children}</CompleteResetContext>;
}

export function useCompleteReset(): CompleteResetAction | null {
  return useContext(CompleteResetContext);
}
