/**
 * Authentication service boundary (design 3.5). Nothing here depends on a backend SDK. Outcomes
 * and failures are domain values. Sessions are reduced to a user id, so UI code never holds a token.
 */
import type { Result } from '../../core/result';

export type AuthFailureKind =
  /** The request did not reach the Auth endpoint (device offline, DNS, blocked). */
  | 'network'
  /** The Auth endpoint answered with a server error or is down (outage, paused project). */
  | 'cloud_unavailable'
  | 'rate_limited'
  /** One kind for every credential failure, so the UI never reveals which part was wrong. */
  | 'invalid_credentials'
  | 'email_not_confirmed'
  /** The verification code is wrong, expired or already used. */
  | 'invalid_code'
  | 'weak_password'
  | 'same_password'
  /** The call needs a signed-in session and there is none. */
  | 'session_required'
  | 'unknown';

/** Fixed, safe text only. Never echoes the backend message, an address, a code or a token. */
export interface AuthFailure {
  readonly kind: AuthFailureKind;
  readonly message: string;
}

export type AuthResult<T> = Result<T, AuthFailure>;

/** Registration always ends in "check your email" (R-13.1 AC7). */
export interface RegisterOutcome {
  readonly status: 'check_email';
}

export type VerifyOutcome =
  /** The code was accepted and a session exists. */
  | { readonly status: 'signed_in'; readonly userId: string }
  /** The code was accepted and the user must log in. */
  | { readonly status: 'verified' };

export interface LoginOutcome {
  readonly status: 'signed_in';
  readonly userId: string;
}

/** Read-only account details for display. Never holds a token. */
export interface AuthProfile {
  readonly fullName: string;
  readonly email: string;
}

export type LogoutScope = 'local' | 'global';

/**
 * Result of reading the stored session. It separates the four cases the session state machine
 * must not confuse (design 3.5, R-13.3 AC9).
 */
export type SessionRead =
  /** No stored session. */
  | { readonly kind: 'none' }
  /** A usable session. */
  | { readonly kind: 'session'; readonly userId: string }
  /**
   * A stored session exists but could not be refreshed because the Auth endpoint could not be
   * reached (`network`) or answered with a server error (`cloud_unavailable`). Not an expiry.
   */
  | {
      readonly kind: 'unreachable';
      readonly userId: string;
      readonly reason: 'network' | 'cloud_unavailable';
    }
  /**
   * The refresh token was definitively rejected (invalid, revoked, already used). `userId` is
   * the stored owner when it could be read before the rejection, otherwise null.
   */
  | { readonly kind: 'rejected'; readonly userId: string | null };

export type AuthEvent =
  | { readonly type: 'initial_session'; readonly userId: string | null }
  | { readonly type: 'signed_in'; readonly userId: string }
  | { readonly type: 'token_refreshed'; readonly userId: string }
  | { readonly type: 'user_updated'; readonly userId: string }
  | { readonly type: 'password_recovery'; readonly userId: string | null }
  | { readonly type: 'signed_out' };

export type Unsubscribe = () => void;

export interface AuthService {
  register(input: {
    fullName: string;
    email: string;
    password: string;
  }): Promise<AuthResult<RegisterOutcome>>;
  verifyEmailCode(email: string, code: string): Promise<AuthResult<VerifyOutcome>>;
  resendVerification(email: string): Promise<AuthResult<void>>;
  login(email: string, password: string): Promise<AuthResult<LoginOutcome>>;
  /** The scope is required. There is no default. */
  logout(scope: LogoutScope): Promise<AuthResult<void>>;
  /** Always the same outcome for known and unknown addresses. */
  requestPasswordReset(email: string): Promise<AuthResult<void>>;
  /** Sets the new password, then signs out the user's other sessions. */
  completePasswordReset(newPassword: string): Promise<AuthResult<void>>;
  updateProfile(input: { fullName: string }): Promise<AuthResult<void>>;
  changePassword(newPassword: string): Promise<AuthResult<void>>;
  /** Name and email of the signed-in user, for display. Never a token. */
  currentProfile(): Promise<AuthResult<AuthProfile>>;
  currentSession(): Promise<SessionRead>;
  onChange(callback: (event: AuthEvent) => void): Unsubscribe;
}
