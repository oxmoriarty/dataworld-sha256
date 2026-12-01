// @vitest-environment jsdom
/**
 * P15.3 SDK spike. Observations from the installed @supabase/supabase-js (see design.md 1.3),
 * made against the real client with a stubbed fetch and in-memory storage. Nothing here talks to
 * a Supabase project. Results that need a live project are listed in design.md 1.3 as unverified.
 */
import type { AuthChangeEvent, EmailOtpType, ResendParams } from '@supabase/supabase-js';
import { isAuthApiError, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authError,
  createHarness,
  fakeToken,
  json,
  sessionPayload,
  userPayload,
  type Harness,
  type Responder,
} from './supabaseHarness';
import { createSupabaseClient } from '../supabaseClient';
import { createSupabaseAuthService, defaultAuthRedirects } from './SupabaseAuthService';
import version from '../../../../node_modules/@supabase/supabase-js/package.json' with { type: 'json' };

const harnesses: Harness[] = [];
const track = (h: Harness): Harness => {
  harnesses.push(h);
  return h;
};

async function settle<T>(promise: Promise<T>): Promise<{ value: T; elapsedMs: number }> {
  const state = { done: false };
  const started = Date.now();
  const tracked = promise.finally(() => {
    state.done = true;
  });
  for (let i = 0; i < 400 && !state.done; i += 1) await vi.advanceTimersByTimeAsync(100);
  const value = await tracked;
  return { value, elapsedMs: Date.now() - started };
}

const past = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;
const future = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;

beforeEach(() => {
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation(() => undefined);
  }
  window.history.replaceState({}, '', '/');
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(harnesses.splice(0).map((h) => h.close()));
  vi.restoreAllMocks();
});

describe('installed version', () => {
  it('is the pinned 2.120.0', () => {
    expect(version.version).toBe('2.120.0');
  });
});

describe('A. signup verification OTP (type level and mocked network)', () => {
  it("the SDK types accept both 'email' and 'signup' for verifyOtp", () => {
    const email: EmailOtpType = 'email';
    const signup: EmailOtpType = 'signup';
    expect([email, signup]).toEqual(['email', 'signup']);
  });

  it("resend accepts only 'signup' or 'email_change' for an email address", () => {
    const ok: ResendParams = { type: 'signup', email: 'a@example.test' };
    expect(ok.type).toBe('signup');
    // @ts-expect-error 'email' is not a resend type
    const bad: ResendParams = { type: 'email', email: 'a@example.test' };
    expect(bad.type).toBe('email');
  });

  it('verifyOtp posts the type unchanged to /verify and returns user and session', async () => {
    for (const type of ['email', 'signup'] as const) {
      const h = track(createHarness({ responder: () => json(200, sessionPayload('u1')) }));
      const { data, error } = await h.client.auth.verifyOtp({
        email: 'a@example.test',
        token: '123456',
        type,
      });
      expect(error).toBeNull();
      expect(h.requests[0]?.path).toBe('/auth/v1/verify');
      expect(h.requests[0]?.body).toMatchObject({ type, token: '123456' });
      expect(data.user?.id).toBe('u1');
      expect(data.session?.user.id).toBe('u1');
      expect(h.storedUserId()).toBe('u1');
    }
  });

  it('a successful verification emits SIGNED_IN, and no event without a session', async () => {
    const withSession = track(createHarness({ responder: () => json(200, sessionPayload('u1')) }));
    const seen: AuthChangeEvent[] = [];
    withSession.client.auth.onAuthStateChange((e) => {
      seen.push(e);
    });
    await withSession.client.auth.verifyOtp({ email: 'a@example.test', token: '1', type: 'email' });
    expect(seen).toContain('SIGNED_IN');

    const without = track(
      createHarness({ responder: () => json(200, { user: userPayload('u1') }) }),
    );
    const none: AuthChangeEvent[] = [];
    without.client.auth.onAuthStateChange((e) => {
      none.push(e);
    });
    const { data } = await without.client.auth.verifyOtp({
      email: 'a@example.test',
      token: '1',
      type: 'email',
    });
    await vi.waitFor(() => {
      expect(none).toContain('INITIAL_SESSION');
    });
    expect(data.session).toBeNull();
    expect(none).not.toContain('SIGNED_IN');
  });

  it("resend for a signup email posts type 'signup' to /resend with the redirect", async () => {
    const h = track(createHarness({ responder: () => json(200, {}) }));
    const { error } = await h.client.auth.resend({
      type: 'signup',
      email: 'a@example.test',
      options: { emailRedirectTo: 'https://app.example.test/verify-email' },
    });
    expect(error).toBeNull();
    expect(h.requests[0]?.path).toBe('/auth/v1/resend');
    expect(h.requests[0]?.body).toMatchObject({ type: 'signup' });
    expect(h.requests[0]?.query.redirect_to).toBe('https://app.example.test/verify-email');
  });
});

describe('B. password recovery', () => {
  it('the SDK has a PASSWORD_RECOVERY event', () => {
    const e: AuthChangeEvent = 'PASSWORD_RECOVERY';
    expect(e).toBe('PASSWORD_RECOVERY');
  });

  it("verifyOtp with type 'recovery' is supported: it saves the session and emits PASSWORD_RECOVERY", async () => {
    const h = track(createHarness({ responder: () => json(200, sessionPayload('u1')) }));
    const seen: AuthChangeEvent[] = [];
    h.client.auth.onAuthStateChange((e) => {
      seen.push(e);
    });
    const { error } = await h.client.auth.verifyOtp({
      email: 'a@example.test',
      token: '123456',
      type: 'recovery',
    });
    expect(error).toBeNull();
    expect(seen).toContain('PASSWORD_RECOVERY');
    expect(seen).not.toContain('SIGNED_IN');
    expect(h.storedUserId()).toBe('u1');
  });

  it('a recovery link on the path /reset-password is detected from the URL fragment', async () => {
    const hash = new URLSearchParams({
      access_token: fakeToken('link-access'),
      refresh_token: fakeToken('link-refresh'),
      expires_in: '3600',
      expires_at: String(future(3600)),
      token_type: 'bearer',
      type: 'recovery',
    }).toString();
    window.history.replaceState({}, '', `/reset-password#${hash}`);
    const h = track(
      createHarness({
        detectSessionInUrl: true,
        responder: (r) =>
          r.path === '/auth/v1/user' ? json(200, userPayload('u1')) : json(404, {}),
      }),
    );
    const service = createSupabaseAuthService(h.client, {
      redirects: defaultAuthRedirects('https://app.example.test'),
      readStoredUserId: h.storedUserId,
    });
    const events: unknown[] = [];
    service.onChange((e) => events.push(e));
    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: 'password_recovery', userId: 'u1' });
    });
    expect(events).not.toContainEqual({ type: 'signed_in', userId: 'u1' });
    // The route is untouched and the tokens are gone from the address bar.
    expect(window.location.pathname).toBe('/reset-password');
    expect(window.location.hash).toBe('');
    expect(h.storedUserId()).toBe('u1');
    expect(h.requests.map((r) => r.path)).toEqual(['/auth/v1/user']);
  });

  it('a signup confirmation link on /verify-email is detected the same way, as SIGNED_IN', async () => {
    const hash = new URLSearchParams({
      access_token: fakeToken('link-access'),
      refresh_token: fakeToken('link-refresh'),
      expires_in: '3600',
      expires_at: String(future(3600)),
      token_type: 'bearer',
      type: 'signup',
    }).toString();
    window.history.replaceState({}, '', `/verify-email#${hash}`);
    const h = track(
      createHarness({
        detectSessionInUrl: true,
        responder: (r) =>
          r.path === '/auth/v1/user' ? json(200, userPayload('u1')) : json(404, {}),
      }),
    );
    const events: AuthChangeEvent[] = [];
    h.client.auth.onAuthStateChange((e) => {
      events.push(e);
    });
    await vi.waitFor(() => {
      expect(events).toContain('SIGNED_IN');
    });
    expect(events).not.toContain('PASSWORD_RECOVERY');
    expect(window.location.pathname).toBe('/verify-email');
  });

  it('an expired or used link arrives as URL error parameters: no event, an error from initialize', async () => {
    window.history.replaceState(
      {},
      '',
      '/reset-password#error=access_denied&error_code=otp_expired&error_description=expired',
    );
    const h = track(createHarness({ detectSessionInUrl: true }));
    const events: AuthChangeEvent[] = [];
    h.client.auth.onAuthStateChange((e) => {
      events.push(e);
    });
    const { error } = await h.client.auth.initialize();
    expect(error?.name).toBe('AuthImplicitGrantRedirectError');
    expect(events).not.toContain('PASSWORD_RECOVERY');
    expect(h.storedUserId()).toBeNull();
    // The SDK leaves the fragment in place, so the app has to read the error code itself.
    expect(window.location.hash).toContain('error_code=otp_expired');
  });

  it('completing recovery needs updateUser on the recovery session', async () => {
    const h = track(
      createHarness({
        stored: sessionPayload('u1'),
        responder: () => json(200, userPayload('u1')),
      }),
    );
    const { error } = await h.client.auth.updateUser({ password: 'x'.repeat(10) });
    expect(error).toBeNull();
    expect(h.requests[0]).toMatchObject({ method: 'PUT', path: '/auth/v1/user', hasBearer: true });
  });
});

describe('C. offline session behaviour (mocked network)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  const blocked: Responder = () => 'network-error';

  it('valid stored token and blocked network: getSession returns the session with no request', async () => {
    const h = track(createHarness({ stored: sessionPayload('u1'), responder: blocked }));
    const { data, error } = await h.client.auth.getSession();
    expect(error).toBeNull();
    expect(data.session?.user.id).toBe('u1');
    expect(h.requests).toHaveLength(0);
  });

  it('expired token and blocked network: session null plus a retryable error after about 25 s, record kept', async () => {
    const h = track(
      createHarness({ stored: sessionPayload('u1', { expires_at: past(60) }), responder: blocked }),
    );
    const { value, elapsedMs } = await settle(h.client.auth.getSession());
    expect(value.data.session).toBeNull();
    expect(isAuthRetryableFetchError(value.error)).toBe(true);
    expect(value.error).toMatchObject({ status: 0 });
    expect(elapsedMs).toBeGreaterThan(20_000);
    expect(elapsedMs).toBeLessThan(35_000);
    expect(h.requests.length).toBeGreaterThan(3);
    expect(h.storedUserId()).toBe('u1');
  });

  it('expired token and Auth 503: the same retryable error with status 503, record kept', async () => {
    const h = track(
      createHarness({
        stored: sessionPayload('u1', { expires_at: past(60) }),
        responder: () => json(503, { msg: 'paused' }),
      }),
    );
    const { value } = await settle(h.client.auth.getSession());
    expect(value.data.session).toBeNull();
    expect(isAuthRetryableFetchError(value.error)).toBe(true);
    expect(value.error).toMatchObject({ status: 503 });
    expect(h.storedUserId()).toBe('u1');
  });

  it.each([
    ['refresh_token_not_found', 400],
    ['refresh_token_already_used', 400],
    ['session_expired', 400],
  ] as const)(
    'expired token and %s: AuthApiError, record removed, SIGNED_OUT emitted',
    async (code, status) => {
      const h = track(
        createHarness({
          stored: sessionPayload('u1', { expires_at: past(60) }),
          responder: () => authError(status, code),
        }),
      );
      const events: AuthChangeEvent[] = [];
      h.client.auth.onAuthStateChange((e) => {
        events.push(e);
      });
      const { value, elapsedMs } = await settle(h.client.auth.getSession());
      expect(value.data.session).toBeNull();
      expect(isAuthApiError(value.error)).toBe(true);
      expect(value.error).toMatchObject({ status, code });
      expect(h.storedUserId()).toBeNull();
      expect(events).toContain('SIGNED_OUT');
      // A definitive answer is not retried.
      expect(elapsedMs).toBeLessThan(1000);
      expect(h.requests).toHaveLength(1);
    },
  );

  it('access token inside the 90 s margin and a rejected refresh: the session is preserved', async () => {
    const h = track(
      createHarness({
        stored: sessionPayload('u1', { expires_at: future(30) }),
        responder: () => authError(400, 'refresh_token_not_found'),
      }),
    );
    const { value } = await settle(h.client.auth.getSession());
    expect(value.error).toBeNull();
    expect(value.data.session?.user.id).toBe('u1');
    expect(h.storedUserId()).toBe('u1');
  });

  it('a failed refresh is cached for 60 s: the second read does not call the endpoint again', async () => {
    const h = track(
      createHarness({
        stored: sessionPayload('u1', { expires_at: past(60) }),
        responder: () => json(503, { msg: 'down' }),
      }),
    );
    await settle(h.client.auth.getSession());
    const calls = h.requests.length;
    const second = await settle(h.client.auth.getSession());
    expect(second.value.error).toMatchObject({ status: 503 });
    expect(h.requests).toHaveLength(calls);
  });

  it('once the network returns the next read refreshes and emits TOKEN_REFRESHED', async () => {
    const h = track(
      createHarness({
        stored: sessionPayload('u1', { expires_at: past(60) }),
        responder: blocked,
      }),
    );
    const events: AuthChangeEvent[] = [];
    h.client.auth.onAuthStateChange((e) => {
      events.push(e);
    });
    await settle(h.client.auth.getSession());
    h.respond(() => json(200, sessionPayload('u1')));
    await vi.advanceTimersByTimeAsync(61_000);
    const { value } = await settle(h.client.auth.getSession());
    expect(value.data.session?.user.id).toBe('u1');
    expect(events).toContain('TOKEN_REFRESHED');
  });

  it('the adapter maps each of these to the approved states', async () => {
    const cases: [Responder, { kind: string; reason?: string }][] = [
      [blocked, { kind: 'unreachable', reason: 'network' }],
      [() => json(503, { msg: 'x' }), { kind: 'unreachable', reason: 'cloud_unavailable' }],
      [() => authError(400, 'refresh_token_not_found'), { kind: 'rejected' }],
    ];
    for (const [responder, expected] of cases) {
      const h = track(
        createHarness({ stored: sessionPayload('u1', { expires_at: past(60) }), responder }),
      );
      const service = createSupabaseAuthService(h.client, {
        redirects: defaultAuthRedirects('https://app.example.test'),
        readStoredUserId: h.storedUserId,
        readTimeoutMs: 120_000,
      });
      const { value } = await settle(service.currentSession());
      expect(value).toMatchObject({ ...expected, userId: 'u1' });
    }
  });
});

describe('D. flow type, redirects and path routing', () => {
  it('the SDK default flow type is implicit', () => {
    const h = track(createHarness({ defaultFlow: true }));
    expect((h.client.auth as unknown as { flowType: string }).flowType).toBe('implicit');
  });

  it('the project client (createSupabaseClient) uses that default and detects sessions in the URL', () => {
    const result = createSupabaseClient(
      {
        VITE_SUPABASE_URL: 'http://localhost:54321',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key',
      },
      { production: false },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const auth = result.value.auth as unknown as { flowType: string; detectSessionInUrl: boolean };
    expect(auth.flowType).toBe('implicit');
    expect(auth.detectSessionInUrl).toBe(true);
    void result.value.auth.stopAutoRefresh();
  });

  it('redirect_to is a query parameter on signUp, resend and recover and is not rewritten', async () => {
    const h = track(createHarness({ responder: () => json(200, userPayload('u1')) }));
    const redirects = defaultAuthRedirects('https://app.example.test');
    const service = createSupabaseAuthService(h.client, { redirects });
    await service.register({ fullName: 'A', email: 'a@example.test', password: 'pw-123456' });
    await service.resendVerification('a@example.test');
    await service.requestPasswordReset('a@example.test');
    expect(h.requests.map((r) => [r.path, r.query.redirect_to])).toEqual([
      ['/auth/v1/signup', 'https://app.example.test/verify-email'],
      ['/auth/v1/resend', 'https://app.example.test/verify-email'],
      ['/auth/v1/recover', 'https://app.example.test/reset-password'],
    ]);
  });

  it('implicit flow sends no code challenge', async () => {
    const h = track(createHarness({ responder: () => json(200, {}) }));
    await h.client.auth.resetPasswordForEmail('a@example.test', { redirectTo: 'https://x.test/r' });
    expect(h.requests[0]?.body).toMatchObject({ code_challenge: null });
  });

  it('pkce flow, if enabled, sends a code challenge and reads ?code= from a path URL', async () => {
    const first = track(createHarness({ flowType: 'pkce', responder: () => json(200, {}) }));
    await first.client.auth.resetPasswordForEmail('a@example.test', {
      redirectTo: 'https://app.example.test/reset-password',
    });
    const challenge = first.requests[0]?.body?.code_challenge;
    expect(typeof challenge).toBe('string');

    window.history.replaceState({}, '', '/reset-password?code=abc123');
    const second = track(
      createHarness({
        flowType: 'pkce',
        detectSessionInUrl: true,
        share: { storage: first.storage, storageKey: first.storageKey },
        responder: (r) =>
          r.path === '/auth/v1/token' && r.query.grant_type === 'pkce'
            ? json(200, sessionPayload('u1'))
            : json(404, {}),
      }),
    );
    const events: AuthChangeEvent[] = [];
    second.client.auth.onAuthStateChange((e) => {
      events.push(e);
    });
    await vi.waitFor(() => {
      expect(events).toContain('PASSWORD_RECOVERY');
    });
    expect(second.requests[0]?.body).toMatchObject({ auth_code: 'abc123' });
    expect(window.location.pathname).toBe('/reset-password');
    expect(window.location.search).toBe('');
  });

  it('a client with the default implicit flow ignores a ?code= URL when no code verifier is stored', async () => {
    window.history.replaceState({}, '', '/reset-password?code=abc123');
    const h = track(createHarness({ detectSessionInUrl: true }));
    const { error } = await h.client.auth.initialize();
    expect(error).toBeNull();
    expect(h.requests).toHaveLength(0);
    expect(window.location.search).toBe('?code=abc123');
  });
});

describe('logout scope (installed SDK)', () => {
  it('signOut without an argument defaults to global, so the adapter always passes a scope', async () => {
    const h = track(
      createHarness({ stored: sessionPayload('u1'), responder: () => json(204, {}) }),
    );
    await h.client.auth.signOut();
    expect(h.requests.find((r) => r.path === '/auth/v1/logout')?.query.scope).toBe('global');
  });
});
