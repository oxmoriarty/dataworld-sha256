/**
 * AuthService over supabase-js (design 3.5). Supabase types stay inside this folder. Nothing here
 * logs, and no raw SDK error or token reaches a caller.
 */
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { err, ok } from '../../../core/result';
import {
  type AuthEvent,
  type AuthService,
  type LogoutScope,
  type SessionRead,
} from '../../../services/auth';
import type { SupabaseClient } from '../supabaseClient';
import {
  classifyAuthError,
  isAuthRetryableFetchError,
  isDefinitiveRejection,
  toFailure,
  unreachableReason,
} from './errors';

export interface AuthRedirects {
  /** Where the signup confirmation email link lands. */
  readonly emailRedirectTo: string;
  /** Where the password recovery email link lands. */
  readonly recoveryRedirectTo: string;
}

export function defaultAuthRedirects(origin: string): AuthRedirects {
  return {
    emailRedirectTo: `${origin}/verify-email`,
    recoveryRedirectTo: `${origin}/reset-password`,
  };
}

export interface SupabaseAuthServiceOptions {
  readonly redirects: AuthRedirects;
  /**
   * Reads the owner of the stored session record without any network call. Needed because a
   * failed refresh returns no session even though the record is kept. Defaults to scanning
   * `localStorage` for the SDK's `sb-*-auth-token` entry.
   */
  readonly readStoredUserId?: () => string | null | Promise<string | null>;
  /**
   * The SDK retries an unreachable refresh with backoff for about 25 s before it answers. When a
   * stored session exists and the read takes longer than this, the result is `unreachable`
   * instead of a long `initializing`. A later definitive rejection still arrives as a
   * sign-out event. Default 8000 ms.
   */
  readonly readTimeoutMs?: number;
}

const DEFAULT_READ_TIMEOUT_MS = 8000;

/** Looks for the SDK's default storage entry. Returns the user id only, never a token. */
export function readStoredUserIdFromLocalStorage(): string | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (!storage) return null;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key === null || !/^sb-.+-auth-token$/.test(key)) continue;
      const parsed: unknown = JSON.parse(storage.getItem(key) ?? 'null');
      if (typeof parsed !== 'object' || parsed === null) continue;
      const user = (parsed as { user?: unknown }).user;
      if (typeof user !== 'object' || user === null) continue;
      const id = (user as { id?: unknown }).id;
      if (typeof id === 'string' && id !== '') return id;
    }
  } catch {
    return null;
  }
  return null;
}

function mapEvent(event: AuthChangeEvent, session: Session | null): AuthEvent | null {
  const userId = session?.user.id ?? null;
  switch (event) {
    case 'INITIAL_SESSION':
      return { type: 'initial_session', userId };
    case 'PASSWORD_RECOVERY':
      return { type: 'password_recovery', userId };
    case 'SIGNED_OUT':
      return { type: 'signed_out' };
    case 'SIGNED_IN':
      return userId === null ? null : { type: 'signed_in', userId };
    case 'TOKEN_REFRESHED':
      return userId === null ? null : { type: 'token_refreshed', userId };
    case 'USER_UPDATED':
      return userId === null ? null : { type: 'user_updated', userId };
    default:
      // MFA events are outside the approved scope.
      return null;
  }
}

export function createSupabaseAuthService(
  client: SupabaseClient,
  options: SupabaseAuthServiceOptions,
): AuthService {
  const { auth } = client;
  const { redirects } = options;
  const readStoredUserId = options.readStoredUserId ?? readStoredUserIdFromLocalStorage;
  const readTimeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;

  const storedUserId = async (): Promise<string | null> => {
    try {
      return await readStoredUserId();
    } catch {
      return null;
    }
  };

  return {
    async register({ fullName, email, password }) {
      const { error } = await auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName }, emailRedirectTo: redirects.emailRedirectTo },
      });
      if (error) {
        // An existing address gets the same neutral outcome as a new one (R-13.1 AC7).
        const code = 'code' in error ? error.code : undefined;
        if (code === 'user_already_exists' || code === 'email_exists') {
          return ok({ status: 'check_email' });
        }
        return err(toFailure(error));
      }
      return ok({ status: 'check_email' });
    },

    async verifyEmailCode(email, code) {
      const { data, error } = await auth.verifyOtp({ email, token: code, type: 'email' });
      if (error) return err(toFailure(error, 'verify'));
      const userId = data.session?.user.id;
      return ok(userId === undefined ? { status: 'verified' } : { status: 'signed_in', userId });
    },

    async resendVerification(email) {
      const { error } = await auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: redirects.emailRedirectTo },
      });
      return error ? err(toFailure(error)) : ok(undefined);
    },

    async login(email, password) {
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error) return err(toFailure(error, 'login'));
      return ok({ status: 'signed_in', userId: data.user.id });
    },

    async logout(scope: LogoutScope) {
      const { error } = await auth.signOut({ scope });
      if (!error) return ok(undefined);
      // A local sign-out removes the stored session before it contacts the server, so only the
      // best-effort token revocation failed. The device is signed out.
      if (scope === 'local' && unreachableReason(error) !== null) return ok(undefined);
      return err(toFailure(error));
    },

    async requestPasswordReset(email) {
      const { error } = await auth.resetPasswordForEmail(email, {
        redirectTo: redirects.recoveryRedirectTo,
      });
      return error ? err(toFailure(error)) : ok(undefined);
    },

    async completePasswordReset(newPassword) {
      const updated = await auth.updateUser({ password: newPassword });
      if (updated.error) return err(toFailure(updated.error));
      const { error } = await auth.signOut({ scope: 'others' });
      return error ? err(toFailure(error)) : ok(undefined);
    },

    async updateProfile({ fullName }) {
      const { error } = await auth.updateUser({ data: { full_name: fullName } });
      return error ? err(toFailure(error)) : ok(undefined);
    },

    async changePassword(newPassword) {
      const { error } = await auth.updateUser({ password: newPassword });
      return error ? err(toFailure(error)) : ok(undefined);
    },

    async currentProfile() {
      try {
        const { data, error } = await auth.getUser();
        if (error) return err(toFailure(error));
        const name: unknown = data.user.user_metadata.full_name;
        return ok({
          fullName: typeof name === 'string' ? name : '',
          email: data.user.email ?? '',
        });
      } catch {
        return err(toFailure(new Error('profile read failed')));
      }
    },

    async currentSession(): Promise<SessionRead> {
      const before = await storedUserId();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const reading = auth.getSession();
        const timedOut = new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => {
            resolve('timeout');
          }, readTimeoutMs);
        });
        // A read that outlives the timeout still settles inside the SDK. Keep it from rejecting unhandled.
        reading.catch(() => undefined);
        const raced = await Promise.race([reading, timedOut]);
        if (raced === 'timeout') {
          return before === null
            ? { kind: 'none' }
            : { kind: 'unreachable', userId: before, reason: 'network' };
        }
        const { data, error } = raced;
        if (data.session) return { kind: 'session', userId: data.session.user.id };
        if (!error) return { kind: 'none' };
        if (before === null) return { kind: 'none' };
        if (isDefinitiveRejection(error)) return { kind: 'rejected', userId: before };
        const reason = isAuthRetryableFetchError(error)
          ? (unreachableReason(error) ?? 'network')
          : classifyAuthError(error, 'general') === 'network'
            ? 'network'
            : 'cloud_unavailable';
        return { kind: 'unreachable', userId: before, reason };
      } catch {
        // A thrown read (storage or lock failure) is not evidence that the session was revoked.
        return before === null
          ? { kind: 'none' }
          : { kind: 'unreachable', userId: before, reason: 'cloud_unavailable' };
      } finally {
        clearTimeout(timer);
      }
    },

    onChange(callback) {
      const { data } = auth.onAuthStateChange((event, session) => {
        const mapped = mapEvent(event, session);
        if (mapped) callback(mapped);
      });
      return () => {
        data.subscription.unsubscribe();
      };
    },
  };
}
