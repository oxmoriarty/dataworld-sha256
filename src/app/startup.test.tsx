// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import { createFakeCloudBackend } from '../testing/fakeCloud';
import type { AppSession } from './auth/appSession';
import type { AppCloudStartup } from './auth/createAppCloud';
import { CLOUD_LOAD_FAILED_TEXT, CLOUD_NOT_CONFIGURED_TEXT } from './shell/CloudUnavailableNotice';
import { LOADING_TEXT, startApp } from './startup';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const session = { id: 'session' } as unknown as AppSession;

function setup(loadCloud: () => Promise<AppCloudStartup>) {
  const root = document.createElement('div');
  document.body.append(root);
  const createSession = vi.fn(() => session);
  const mount = vi.fn();
  return {
    root,
    createSession,
    mount,
    run: () => startApp({ root, loadCloud, createSession, mount }),
  };
}

describe('startApp', () => {
  it('shows a loading placeholder while the cloud chunk is loading, and mounts after', async () => {
    let finish: (v: AppCloudStartup) => void = () => undefined;
    const t = setup(
      () =>
        new Promise<AppCloudStartup>((resolve) => {
          finish = resolve;
        }),
    );
    const running = t.run();
    const status = t.root.querySelector('[role="status"]');
    expect(status?.textContent).toBe(LOADING_TEXT);
    expect(t.mount).not.toHaveBeenCalled();
    const { cloud } = createFakeCloudBackend();
    finish({ kind: 'ready', cloud });
    await running;
    expect(t.mount).toHaveBeenCalledWith(session, cloud);
    expect(t.createSession).toHaveBeenCalledWith();
  });

  it('mounts without a backend, and with an auth service that cannot sign in, when the chunk failed', async () => {
    const t = setup(() => Promise.resolve({ kind: 'unavailable', reason: 'load_failed' }));
    await t.run();
    expect(t.mount).toHaveBeenCalledWith(session, null, 'load_failed');
    const auth = (t.createSession.mock.calls[0] as unknown[])[0] as {
      login: () => Promise<{ ok: boolean }>;
      currentSession: () => Promise<{ kind: string }>;
    };
    expect((await auth.login()).ok).toBe(false);
    expect(await auth.currentSession()).toEqual({ kind: 'none' });
  });

  it('does the same when Supabase is not configured', async () => {
    const t = setup(() => Promise.resolve({ kind: 'unavailable', reason: 'not_configured' }));
    await t.run();
    expect(t.mount).toHaveBeenCalledWith(session, null, 'not_configured');
  });
});

describe('the cloud unavailable notice', () => {
  it('tells the user the cloud chunk did not load, offers Reload, and App does not crash', async () => {
    render(<App cloudUnavailable="load_failed" />);
    expect(screen.getByRole('alert').textContent).toContain(CLOUD_LOAD_FAILED_TEXT);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('tells the user cloud storage is not configured, with no Reload', () => {
    render(<App cloudUnavailable="not_configured" />);
    expect(screen.getByRole('alert').textContent).toContain(CLOUD_NOT_CONFIGURED_TEXT);
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('shows no notice when the cloud is present', () => {
    const cloud: CloudBackend = createFakeCloudBackend().cloud;
    render(<App cloud={cloud} />);
    expect(screen.queryByText(/Cloud storage/)).toBeNull();
  });
});
