// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createAppSession } from './appSession';
import { createAppAuth } from './createAppAuth';
import { createUnavailableAuthService } from './unavailableAuthService';

describe('production session wiring without Supabase configuration', () => {
  it('starts in initializing and settles as unauthenticated', async () => {
    const session = createAppSession();
    expect(session.store.getState().status).toBe('initializing');
    await session.controller.start();
    expect(session.store.getState().status).toBe('unauthenticated');
    session.dispose();
  });

  it('falls back to the unavailable service when the configuration is missing', async () => {
    const auth = createAppAuth();
    await expect(auth.currentSession()).resolves.toEqual({ kind: 'none' });
    const login = await auth.login('a@example.test', 'x');
    expect(login.ok).toBe(false);
    expect(!login.ok && login.error.kind).toBe('cloud_unavailable');
  });
});

describe('local data owner wiring', () => {
  it('exposes the local data service and opens no database for a session by itself', async () => {
    const session = createAppSession();
    expect(await session.localData.inspect('A')).toEqual({
      exists: false,
      pendingOperations: 0,
      cloudUnreachable: false,
    });
    session.dispose();
  });
});

describe('createUnavailableAuthService', () => {
  it('reports the cloud as unavailable for every call that needs it', async () => {
    const auth = createUnavailableAuthService();
    for (const result of [
      await auth.register({ fullName: 'A', email: 'a@example.test', password: 'x' }),
      await auth.verifyEmailCode('a@example.test', '1'),
      await auth.requestPasswordReset('a@example.test'),
      await auth.changePassword('x'),
    ]) {
      expect(!result.ok && result.error.kind).toBe('cloud_unavailable');
    }
    const unsubscribe = auth.onChange(() => undefined);
    unsubscribe();
  });
});
