import { describe, expect, it } from 'vitest';
import type { AuthEvent, AuthService } from '../../services/auth';
import { FakeAuthService } from './FakeAuthService';

describe('FakeAuthService', () => {
  it('is usable as an AuthService', () => {
    const service: AuthService = new FakeAuthService();
    expect(typeof service.logout).toBe('function');
  });

  it('logs in, emits events and clears the session on logout, recording only the scope', async () => {
    const fake = new FakeAuthService();
    const events: AuthEvent[] = [];
    const off = fake.onChange((e) => events.push(e));
    expect(await fake.login()).toEqual({
      ok: true,
      value: { status: 'signed_in', userId: 'user-1' },
    });
    expect(await fake.currentSession()).toEqual({ kind: 'session', userId: 'user-1' });
    await fake.logout('global');
    expect(await fake.currentSession()).toEqual({ kind: 'none' });
    expect(events).toEqual([{ type: 'signed_in', userId: 'user-1' }, { type: 'signed_out' }]);
    expect(fake.calls).toEqual([
      { method: 'login' },
      { method: 'currentSession' },
      { method: 'logout', scope: 'global' },
      { method: 'currentSession' },
    ]);
    off();
    expect(fake.listenerCount).toBe(0);
  });

  it('simulates offline, outage and revocation only when a refresh is needed', async () => {
    const fake = new FakeAuthService();
    fake.setStoredSession('u1');
    fake.setNetwork('offline');
    expect(await fake.currentSession()).toEqual({ kind: 'session', userId: 'u1' });
    fake.setStoredSession('u1', { accessTokenExpired: true });
    expect(await fake.currentSession()).toEqual({
      kind: 'unreachable',
      userId: 'u1',
      reason: 'network',
    });
    fake.setNetwork('online');
    fake.setCloud('down');
    expect(await fake.currentSession()).toEqual({
      kind: 'unreachable',
      userId: 'u1',
      reason: 'cloud_unavailable',
    });
    fake.setCloud('up');
    fake.setRefreshToken('invalid');
    expect(await fake.currentSession()).toEqual({ kind: 'rejected', userId: 'u1' });
    expect(await fake.currentSession()).toEqual({ kind: 'none' });
  });

  it('fails queued calls once, in order, with safe failures', async () => {
    const fake = new FakeAuthService();
    fake.failNext('register', 'rate_limited');
    expect(await fake.register()).toMatchObject({ ok: false, error: { kind: 'rate_limited' } });
    expect(await fake.register()).toEqual({ ok: true, value: { status: 'check_email' } });
    fake.setNetwork('offline');
    expect(await fake.login()).toMatchObject({ ok: false, error: { kind: 'network' } });
  });

  it('can override the read result', async () => {
    const fake = new FakeAuthService();
    fake.overrideRead({ kind: 'rejected', userId: null });
    expect(await fake.currentSession()).toEqual({ kind: 'rejected', userId: null });
    fake.overrideRead(null);
    expect(await fake.currentSession()).toEqual({ kind: 'none' });
  });
});
