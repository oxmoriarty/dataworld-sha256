/**
 * Deterministic AuthService double. Test code only: production entry points must never import
 * this folder (checked by `npm run check:boundaries`). It is not a second implementation. It
 * holds a stored session, a network switch, a cloud switch and a refresh-token switch so tests
 * can reproduce offline, outage and revocation without a network.
 */
import { err, ok } from '../../core/result';
import {
  authFailure,
  type AuthEvent,
  type AuthProfile,
  type AuthFailureKind,
  type AuthResult,
  type AuthService,
  type LogoutScope,
  type SessionRead,
  type Unsubscribe,
  type VerifyOutcome,
} from '../../services/auth';

export type FakeAuthMethod =
  | 'register'
  | 'verifyEmailCode'
  | 'resendVerification'
  | 'login'
  | 'logout'
  | 'requestPasswordReset'
  | 'completePasswordReset'
  | 'updateProfile'
  | 'changePassword'
  | 'currentProfile'
  | 'currentSession';

/** A recorded call. Only non-secret arguments are kept (never a password, code or token). */
export interface FakeAuthCall {
  readonly method: FakeAuthMethod;
  readonly scope?: LogoutScope;
}

export class FakeAuthService implements AuthService {
  /** Id given to the session created by `login` and by a verification that signs in. */
  nextUserId = 'user-1';
  /** True when the stored access token has expired, so reading the session needs a refresh. */
  accessTokenExpired = false;

  /** Name and email returned by `currentProfile`. */
  profile: AuthProfile = { fullName: 'Ada Lovelace', email: 'ada@example.test' };

  private storedUserId: string | null = null;
  private online = true;
  private cloudUp = true;
  private refreshTokenValid = true;
  private readOverride: SessionRead | null = null;
  private readonly queuedFailures = new Map<FakeAuthMethod, AuthFailureKind[]>();
  private listeners = new Set<(event: AuthEvent) => void>();
  private readonly log: FakeAuthCall[] = [];

  // ---- test controls ----

  /** Sets the stored session without emitting an event. Null removes it. */
  setStoredSession(userId: string | null, options?: { accessTokenExpired?: boolean }): void {
    this.storedUserId = userId;
    this.accessTokenExpired = options?.accessTokenExpired ?? false;
  }

  setNetwork(state: 'online' | 'offline'): void {
    this.online = state === 'online';
  }

  /** `down` makes the Auth endpoint answer with server errors. */
  setCloud(state: 'up' | 'down'): void {
    this.cloudUp = state === 'up';
  }

  /** `invalid` makes a refresh a definitive rejection (revoked or unknown refresh token). */
  setRefreshToken(state: 'valid' | 'invalid'): void {
    this.refreshTokenValid = state === 'valid';
  }

  /** Forces the next and every later `currentSession` result until cleared with null. */
  overrideRead(result: SessionRead | null): void {
    this.readOverride = result;
  }

  /** The next call of `method` fails once with `kind`. Calls are consumed in order. */
  failNext(method: FakeAuthMethod, kind: AuthFailureKind): void {
    const queue = this.queuedFailures.get(method) ?? [];
    queue.push(kind);
    this.queuedFailures.set(method, queue);
  }

  /** Delivers an event to every subscriber in subscription order. */
  emit(event: AuthEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /** The user opened a password-recovery link: a session exists and the recovery event fires. */
  simulateRecoveryLink(userId = this.nextUserId): void {
    this.storedUserId = userId;
    this.accessTokenExpired = false;
    this.emit({ type: 'password_recovery', userId });
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  get calls(): readonly FakeAuthCall[] {
    return this.log;
  }

  // ---- AuthService ----

  /** Addresses the double treats as already registered. The outcome is the same either way. */
  readonly existingEmails = new Set<string>();
  /** Addresses passed to `register`, in call order (never a password). */
  readonly registeredEmails: string[] = [];

  register(input?: { email: string }): Promise<AuthResult<{ status: 'check_email' }>> {
    return Promise.resolve(
      this.run('register', () => {
        if (input) {
          this.registeredEmails.push(input.email);
          this.existingEmails.add(input.email);
        }
        return ok({ status: 'check_email' as const });
      }),
    );
  }

  verifyEmailCode(): Promise<AuthResult<VerifyOutcome>> {
    return Promise.resolve(
      this.run<VerifyOutcome>('verifyEmailCode', () => ok({ status: 'verified' as const })),
    );
  }

  resendVerification(): Promise<AuthResult<void>> {
    return Promise.resolve(this.run('resendVerification', () => ok(undefined)));
  }

  login(): Promise<AuthResult<{ status: 'signed_in'; userId: string }>> {
    return Promise.resolve(
      this.run('login', () => {
        this.storedUserId = this.nextUserId;
        this.accessTokenExpired = false;
        this.emit({ type: 'signed_in', userId: this.nextUserId });
        return ok({ status: 'signed_in' as const, userId: this.nextUserId });
      }),
    );
  }

  logout(scope: LogoutScope): Promise<AuthResult<void>> {
    return Promise.resolve(
      this.run(
        'logout',
        () => {
          this.storedUserId = null;
          this.emit({ type: 'signed_out' });
          return ok(undefined);
        },
        scope,
      ),
    );
  }

  requestPasswordReset(): Promise<AuthResult<void>> {
    return Promise.resolve(this.run('requestPasswordReset', () => ok(undefined)));
  }

  completePasswordReset(): Promise<AuthResult<void>> {
    return Promise.resolve(
      this.run('completePasswordReset', () => {
        if (this.storedUserId === null) return err(authFailure('session_required'));
        this.emit({ type: 'user_updated', userId: this.storedUserId });
        return ok(undefined);
      }),
    );
  }

  updateProfile(input?: { fullName: string }): Promise<AuthResult<void>> {
    return Promise.resolve(
      this.run('updateProfile', () => {
        if (input) this.profile = { ...this.profile, fullName: input.fullName };
        return ok(undefined);
      }),
    );
  }

  currentProfile(): Promise<AuthResult<AuthProfile>> {
    return Promise.resolve(
      this.run('currentProfile', () =>
        this.storedUserId === null ? err(authFailure('session_required')) : ok(this.profile),
      ),
    );
  }

  changePassword(): Promise<AuthResult<void>> {
    return Promise.resolve(this.run('changePassword', () => ok(undefined)));
  }

  currentSession(): Promise<SessionRead> {
    this.log.push({ method: 'currentSession' });
    return Promise.resolve(this.readNow());
  }

  onChange(callback: (event: AuthEvent) => void): Unsubscribe {
    const entry = (event: AuthEvent): void => {
      callback(event);
    };
    this.listeners.add(entry);
    return () => {
      this.listeners.delete(entry);
    };
  }

  // ---- internals ----

  private readNow(): SessionRead {
    if (this.readOverride) return this.readOverride;
    const userId = this.storedUserId;
    if (userId === null) return { kind: 'none' };
    if (!this.accessTokenExpired) return { kind: 'session', userId };
    // Refresh needed.
    if (!this.online) return { kind: 'unreachable', userId, reason: 'network' };
    if (!this.cloudUp) return { kind: 'unreachable', userId, reason: 'cloud_unavailable' };
    if (!this.refreshTokenValid) {
      this.storedUserId = null;
      // Like the SDK: the record is removed and SIGNED_OUT is emitted before the read returns.
      this.emit({ type: 'signed_out' });
      return { kind: 'rejected', userId };
    }
    this.accessTokenExpired = false;
    return { kind: 'session', userId };
  }

  private run<T>(
    method: FakeAuthMethod,
    succeed: () => AuthResult<T>,
    scope?: LogoutScope,
  ): AuthResult<T> {
    this.log.push(scope === undefined ? { method } : { method, scope });
    const queued = this.queuedFailures.get(method)?.shift();
    if (queued) return err(authFailure(queued));
    if (!this.online) return err(authFailure('network'));
    if (!this.cloudUp) return err(authFailure('cloud_unavailable'));
    return succeed();
  }
}
