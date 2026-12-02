// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authFailure, type AuthService } from '../../../services/auth';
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
import { createSupabaseAuthService, defaultAuthRedirects } from './SupabaseAuthService';

const redirects = defaultAuthRedirects('https://app.example.test');
const harnesses: Harness[] = [];

function setup(responder: Responder, stored?: Record<string, unknown>, readTimeoutMs = 120_000) {
  const harness = createHarness({ responder, ...(stored ? { stored } : {}) });
  harnesses.push(harness);
  const service: AuthService = createSupabaseAuthService(harness.client, {
    redirects,
    readStoredUserId: harness.storedUserId,
    readTimeoutMs,
  });
  return { harness, service };
}

/** Runs fake time forward until the promise settles. The SDK retries failed refreshes with backoff. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const state = { done: false };
  const tracked = promise.finally(() => {
    state.done = true;
  });
  for (let i = 0; i < 120 && !state.done; i += 1) await vi.advanceTimersByTimeAsync(1000);
  return tracked;
}

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(harnesses.splice(0).map((h) => h.close()));
  vi.restoreAllMocks();
});

const PASSWORD = ['pass', 'word', '1'].join('-');

describe('register', () => {
  it('maps the full name to user metadata and sends the redirect', async () => {
    const { harness, service } = setup(() => json(200, userPayload('u1')));
    const result = await service.register({
      fullName: 'Ada Lovelace',
      email: 'ada@example.test',
      password: PASSWORD,
    });
    expect(result).toEqual({ ok: true, value: { status: 'check_email' } });
    const req = harness.requests[0];
    expect(req?.path).toBe('/auth/v1/signup');
    expect(req?.query.redirect_to).toBe('https://app.example.test/verify-email');
    expect(req?.body).toMatchObject({
      email: 'ada@example.test',
      password: PASSWORD,
      data: { full_name: 'Ada Lovelace' },
    });
  });

  it('gives the same outcome for an existing address', async () => {
    const { service } = setup(() => authError(422, 'user_already_exists'));
    const result = await service.register({
      fullName: 'A',
      email: 'a@example.test',
      password: PASSWORD,
    });
    expect(result).toEqual({ ok: true, value: { status: 'check_email' } });
  });

  it.each([
    [429, 'over_email_send_rate_limit', 'rate_limited'],
    [422, 'weak_password', 'weak_password'],
  ] as const)('maps %s %s to %s', async (status, code, kind) => {
    const { service } = setup(() => authError(status, code));
    const result = await service.register({
      fullName: 'A',
      email: 'a@example.test',
      password: PASSWORD,
    });
    expect(result).toMatchObject({ ok: false, error: { kind } });
  });
});

describe('verifyEmailCode and resend', () => {
  it("verifies with type 'email' and reports a signed-in session", async () => {
    const { harness, service } = setup(() => json(200, sessionPayload('u1')));
    const result = await service.verifyEmailCode('a@example.test', '123456');
    expect(result).toEqual({ ok: true, value: { status: 'signed_in', userId: 'u1' } });
    expect(harness.requests[0]?.path).toBe('/auth/v1/verify');
    expect(harness.requests[0]?.body).toMatchObject({
      email: 'a@example.test',
      token: '123456',
      type: 'email',
    });
  });

  it('reports verified when no session comes back', async () => {
    const { service } = setup(() => json(200, { user: userPayload('u1') }));
    const result = await service.verifyEmailCode('a@example.test', '123456');
    expect(result).toEqual({ ok: true, value: { status: 'verified' } });
  });

  it.each([
    [403, 'otp_expired'],
    [400, 'unmapped_code'],
  ] as const)('maps a %s %s answer to invalid_code', async (status, code) => {
    const { service } = setup(() => authError(status, code));
    const result = await service.verifyEmailCode('a@example.test', '000000');
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_code' } });
  });

  it("resends a signup email with type 'signup' and the redirect", async () => {
    const { harness, service } = setup(() => json(200, {}));
    const result = await service.resendVerification('a@example.test');
    expect(result).toEqual({ ok: true, value: undefined });
    expect(harness.requests[0]?.path).toBe('/auth/v1/resend');
    expect(harness.requests[0]?.body).toMatchObject({ email: 'a@example.test', type: 'signup' });
    expect(harness.requests[0]?.query.redirect_to).toBe('https://app.example.test/verify-email');
  });
});

describe('login', () => {
  it('signs in with email and password and returns only the user id', async () => {
    const { harness, service } = setup(() => json(200, sessionPayload('u1')));
    const result = await service.login('a@example.test', PASSWORD);
    expect(result).toEqual({ ok: true, value: { status: 'signed_in', userId: 'u1' } });
    expect(harness.requests[0]?.path).toBe('/auth/v1/token');
    expect(harness.requests[0]?.query.grant_type).toBe('password');
    expect(JSON.stringify(result)).not.toContain(fakeToken('access-u1'));
  });

  it('uses one failure for every credential error', async () => {
    for (const [status, code] of [
      [400, 'invalid_credentials'],
      [400, 'something_else'],
      [422, 'validation_failed'],
    ] as const) {
      const { service } = setup(() => authError(status, code));
      expect(await service.login('a@example.test', PASSWORD)).toMatchObject({
        ok: false,
        error: { kind: 'invalid_credentials' },
      });
    }
  });

  it('distinguishes an unconfirmed email', async () => {
    const { service } = setup(() => authError(400, 'email_not_confirmed'));
    expect(await service.login('a@example.test', PASSWORD)).toMatchObject({
      ok: false,
      error: { kind: 'email_not_confirmed' },
    });
  });
});

describe('logout', () => {
  const stored = sessionPayload('u1');

  it.each(['local', 'global'] as const)('sends scope %s explicitly', async (scope) => {
    const { harness, service } = setup(() => json(204, {}), stored);
    expect(await service.logout(scope)).toEqual({ ok: true, value: undefined });
    const req = harness.requests.find((r) => r.path === '/auth/v1/logout');
    expect(req?.query.scope).toBe(scope);
    expect(harness.storedUserId()).toBeNull();
  });

  it('signs the device out locally even when revocation cannot reach the server', async () => {
    const { harness, service } = setup(() => 'network-error', stored);
    expect(await service.logout('local')).toEqual({ ok: true, value: undefined });
    expect(harness.storedUserId()).toBeNull();
  });

  it('reports a failed global logout and keeps the session', async () => {
    const { harness, service } = setup(() => 'network-error', stored);
    expect(await service.logout('global')).toMatchObject({ ok: false, error: { kind: 'network' } });
    expect(harness.storedUserId()).toBe('u1');
  });

  it('has no overload without a scope', () => {
    const { service } = setup(() => json(204, {}));
    // @ts-expect-error scope is required
    void service.logout();
  });
});

describe('password reset and account updates', () => {
  it('requests a reset with the recovery redirect', async () => {
    const { harness, service } = setup(() => json(200, {}));
    expect(await service.requestPasswordReset('a@example.test')).toEqual({
      ok: true,
      value: undefined,
    });
    expect(harness.requests[0]?.path).toBe('/auth/v1/recover');
    expect(harness.requests[0]?.query.redirect_to).toBe('https://app.example.test/reset-password');
  });

  it('updates the password, then signs out the other sessions', async () => {
    const { harness, service } = setup(
      (r) => (r.path === '/auth/v1/user' ? json(200, userPayload('u1')) : json(204, {})),
      sessionPayload('u1'),
    );
    expect(await service.completePasswordReset(PASSWORD)).toEqual({ ok: true, value: undefined });
    expect(harness.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'PUT /auth/v1/user',
      'POST /auth/v1/logout',
    ]);
    expect(harness.requests[0]?.body).toMatchObject({ password: PASSWORD });
    expect(harness.requests[1]?.query.scope).toBe('others');
    // This device keeps its session.
    expect(harness.storedUserId()).toBe('u1');
  });

  it('does not sign out others when the password update fails', async () => {
    const { harness, service } = setup(() => authError(422, 'same_password'), sessionPayload('u1'));
    expect(await service.completePasswordReset(PASSWORD)).toMatchObject({
      ok: false,
      error: { kind: 'same_password' },
    });
    expect(harness.requests).toHaveLength(1);
  });

  it('needs a session to change the password', async () => {
    const { harness, service } = setup(() => json(200, userPayload('u1')));
    expect(await service.changePassword(PASSWORD)).toMatchObject({
      ok: false,
      error: { kind: 'session_required' },
    });
    expect(harness.requests).toHaveLength(0);
  });

  it('changes the password with one update', async () => {
    const { harness, service } = setup(() => json(200, userPayload('u1')), sessionPayload('u1'));
    expect(await service.changePassword(PASSWORD)).toEqual({ ok: true, value: undefined });
    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.body).toMatchObject({ password: PASSWORD });
  });

  it('updates the profile name through user metadata', async () => {
    const { harness, service } = setup(() => json(200, userPayload('u1')), sessionPayload('u1'));
    expect(await service.updateProfile({ fullName: 'Grace Hopper' })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(harness.requests[0]?.method).toBe('PUT');
    expect(harness.requests[0]?.body).toMatchObject({ data: { full_name: 'Grace Hopper' } });
  });
});

describe('currentSession', () => {
  const output: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    output.length = 0;
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        output.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
      });
    }
  });

  it('returns none without a stored session', async () => {
    const { service } = setup(() => json(500, {}));
    expect(await settle(service.currentSession())).toEqual({ kind: 'none' });
  });

  it('returns the stored session without a network call while the token is valid', async () => {
    const { harness, service } = setup(() => 'network-error', sessionPayload('u1'));
    expect(await settle(service.currentSession())).toEqual({ kind: 'session', userId: 'u1' });
    expect(harness.requests).toHaveLength(0);
  });

  const expired = (id: string) =>
    sessionPayload(id, { expires_at: Math.floor(Date.now() / 1000) - 60 });

  it('is unreachable (network), not expired, when refresh cannot reach the endpoint', async () => {
    const { harness, service } = setup(() => 'network-error', expired('u1'));
    expect(await settle(service.currentSession())).toEqual({
      kind: 'unreachable',
      userId: 'u1',
      reason: 'network',
    });
    expect(harness.storedUserId()).toBe('u1');
  });

  it.each([500, 502, 503, 504, 522])('is cloud_unavailable on a %s answer', async (status) => {
    const { service } = setup(() => json(status, { msg: 'down' }), expired('u1'));
    expect(await settle(service.currentSession())).toEqual({
      kind: 'unreachable',
      userId: 'u1',
      reason: 'cloud_unavailable',
    });
  });

  it('is cloud_unavailable, not rejected, on a 429 or an unknown 404', async () => {
    for (const status of [429, 404]) {
      const { service } = setup(() => authError(status, 'x'), expired('u1'));
      expect(await settle(service.currentSession())).toMatchObject({
        kind: 'unreachable',
        reason: 'cloud_unavailable',
      });
    }
  });

  it.each([
    [400, 'refresh_token_not_found'],
    [400, 'refresh_token_already_used'],
    [400, 'invalid_grant'],
  ] as const)('is rejected on a definitive %s %s answer', async (status, code) => {
    const { harness, service } = setup(() => authError(status, code), expired('u1'));
    expect(await settle(service.currentSession())).toEqual({ kind: 'rejected', userId: 'u1' });
    expect(harness.storedUserId()).toBeNull();
  });

  it('stops waiting after the read timeout and reports unreachable, not expired', async () => {
    const { harness, service } = setup(() => 'network-error', expired('u1'), 5000);
    const read = await settle(service.currentSession());
    expect(read).toEqual({ kind: 'unreachable', userId: 'u1', reason: 'network' });
    expect(harness.storedUserId()).toBe('u1');
  });

  it('the SDK console output during a failed refresh carries no token', async () => {
    const { service } = setup(() => 'network-error', expired('u1'));
    await settle(service.currentSession());
    expect(output.join('\n')).not.toContain('tok-');
  });

  it('refreshes and returns the session when the endpoint answers', async () => {
    const { service } = setup(() => json(200, sessionPayload('u1')), expired('u1'));
    expect(await settle(service.currentSession())).toEqual({ kind: 'session', userId: 'u1' });
  });
});

describe('onChange', () => {
  it('maps SDK events to domain events and never passes a session through', async () => {
    const { harness, service } = setup(() => json(200, sessionPayload('u1')));
    const events: unknown[] = [];
    const off = service.onChange((e) => events.push(e));
    await harness.client.auth.signInWithPassword({ email: 'a@example.test', password: PASSWORD });
    await service.logout('local');
    expect(events).toContainEqual({ type: 'signed_in', userId: 'u1' });
    expect(events).toContainEqual({ type: 'signed_out' });
    expect(JSON.stringify(events)).not.toContain('tok-');
    off();
  });

  it('stops delivering after unsubscribe', async () => {
    const { harness, service } = setup(() => json(200, sessionPayload('u1')));
    const callback = vi.fn();
    const off = service.onChange(callback);
    await Promise.resolve();
    callback.mockClear();
    off();
    await harness.client.auth.signInWithPassword({ email: 'a@example.test', password: PASSWORD });
    expect(callback).not.toHaveBeenCalled();
  });
});

describe('error mapping', () => {
  it('maps unreachable and server errors on any call', async () => {
    const net = setup(() => 'network-error').service;
    expect(await net.requestPasswordReset('a@example.test')).toMatchObject({
      ok: false,
      error: { kind: 'network' },
    });
    const down = setup(() => json(503, { msg: 'paused' })).service;
    expect(await down.requestPasswordReset('a@example.test')).toMatchObject({
      ok: false,
      error: { kind: 'cloud_unavailable' },
    });
  });

  it('never leaks backend text, the address, the password or a token in a failure', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const { service } = setup(() => authError(400, 'invalid_credentials'));
    const result = await service.login('secret-user@example.test', PASSWORD);
    const text = JSON.stringify(result);
    expect(text).not.toContain('backend detail text');
    expect(text).not.toContain('secret-user');
    expect(text).not.toContain(PASSWORD);
    expect(Object.keys(result.ok ? {} : result.error).sort()).toEqual(['kind', 'message']);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('currentProfile', () => {
  it('returns the name and email only', async () => {
    const payload = {
      ...userPayload('u1'),
      user_metadata: { full_name: 'Ada Lovelace' },
    };
    const { service } = setup(() => json(200, payload), sessionPayload('u1'));
    const result = await service.currentProfile();
    expect(result).toEqual({
      ok: true,
      value: { fullName: 'Ada Lovelace', email: 'u1@example.test' },
    });
  });

  it('uses an empty name when none is stored', async () => {
    const { service } = setup(() => json(200, userPayload('u1')), sessionPayload('u1'));
    expect(await service.currentProfile()).toEqual({
      ok: true,
      value: { fullName: '', email: 'u1@example.test' },
    });
  });

  it('maps a rejected read to a fixed failure', async () => {
    const { service } = setup(() => authError(401, 'bad_jwt'), sessionPayload('u1'));
    const result = await service.currentProfile();
    expect(result).toEqual({ ok: false, error: authFailure('session_required') });
  });
});
