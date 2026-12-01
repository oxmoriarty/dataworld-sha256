import { createStore, type Store } from './store';

/** Design 3.5. Holds no tokens or emails. */
export type SessionState =
  | { readonly status: 'initializing' }
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'authenticated'; readonly userId: string }
  | { readonly status: 'authenticated-offline'; readonly userId: string }
  | { readonly status: 'expired'; readonly userId: string }
  | { readonly status: 'recovery' };

/** The userId that protected stores may exist for, otherwise null. */
export function sessionUserId(state: SessionState): string | null {
  return state.status === 'authenticated' || state.status === 'authenticated-offline'
    ? state.userId
    : null;
}

/** P15 will start from 'initializing' while the stored session is restored. */
export function createSessionStore(
  initial: SessionState = { status: 'unauthenticated' },
): Store<SessionState> {
  return createStore<SessionState>(initial);
}

export const sessionActions = {
  initializing: (): SessionState => ({ status: 'initializing' }),
  unauthenticated: (): SessionState => ({ status: 'unauthenticated' }),
  authenticated: (userId: string): SessionState => ({ status: 'authenticated', userId }),
  authenticatedOffline: (userId: string): SessionState => ({
    status: 'authenticated-offline',
    userId,
  }),
  expired: (userId: string): SessionState => ({ status: 'expired', userId }),
  recovery: (): SessionState => ({ status: 'recovery' }),
};
