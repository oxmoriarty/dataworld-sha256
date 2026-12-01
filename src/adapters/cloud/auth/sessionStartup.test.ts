// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionController } from '../../../state/sessionController';
import {
  authError,
  createHarness,
  json,
  sessionPayload,
  type Harness,
  type Responder,
} from './supabaseHarness';
import { createSupabaseAuthService, defaultAuthRedirects } from './SupabaseAuthService';

const harnesses: Harness[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(harnesses.splice(0).map((h) => h.close()));
});

async function startWith(responder: Responder, stored: Record<string, unknown>) {
  vi.useFakeTimers();
  const harness = createHarness({ responder, stored });
  harnesses.push(harness);
  const service = createSupabaseAuthService(harness.client, {
    redirects: defaultAuthRedirects('https://app.example.test'),
    readStoredUserId: harness.storedUserId,
    readTimeoutMs: 120_000,
  });
  const controller = createSessionController({
    auth: service,
    network: { isOnline: () => true, subscribe: () => () => undefined },
  });
  const started = controller.start();
  for (let i = 0; i < 120; i += 1) await vi.advanceTimersByTimeAsync(1000);
  await started;
  return { controller, harness };
}

const expiredSession = () =>
  sessionPayload('u1', { expires_at: Math.floor(Date.now() / 1000) - 60 });

describe('session controller over the real adapter and SDK', () => {
  it('a rejected refresh at startup ends in expired with the owner known', async () => {
    const { controller, harness } = await startWith(
      () => authError(400, 'refresh_token_not_found'),
      expiredSession(),
    );
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
    expect(harness.storedUserId()).toBeNull();
    controller.dispose();
  });

  it('an unreachable cloud at startup keeps authenticated-offline', async () => {
    const { controller } = await startWith(() => json(503, { msg: 'down' }), expiredSession());
    expect(controller.getState().status).toBe('authenticated-offline');
    controller.dispose();
  });

  it('no stored session ends in unauthenticated', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ responder: () => json(404, {}) });
    harnesses.push(harness);
    const controller = createSessionController({
      auth: createSupabaseAuthService(harness.client, {
        redirects: defaultAuthRedirects('https://app.example.test'),
        readStoredUserId: harness.storedUserId,
      }),
      network: { isOnline: () => true, subscribe: () => () => undefined },
    });
    await controller.start();
    expect(controller.getState().status).toBe('unauthenticated');
    controller.dispose();
  });
});
