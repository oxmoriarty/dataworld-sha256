// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from '../../state/store';
import { OfflineNotice, UpdatePrompt } from './ServiceWorkerUi';
import type { ServiceWorkerClient, UpdateState } from './serviceWorkerClient';

afterEach(cleanup);

function fakeClient(updateReady: boolean) {
  const updates = createStore<UpdateState>({ updateReady });
  const client: ServiceWorkerClient = {
    updates,
    register: () => Promise.resolve(),
    applyUpdate: vi.fn(),
    dismissUpdate: vi.fn(),
    setAuthenticated: vi.fn(),
  };
  return client;
}

describe('UpdatePrompt', () => {
  it('renders nothing when no update is waiting', () => {
    render(<UpdatePrompt client={fakeClient(false)} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('informs the user and applies only on the Update now button', async () => {
    const client = fakeClient(true);
    render(<UpdatePrompt client={client} />);
    expect(screen.getByRole('status').textContent).toMatch(/new version/i);
    expect(client.applyUpdate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(client.applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('lets the user postpone', async () => {
    const client = fakeClient(true);
    render(<UpdatePrompt client={client} />);
    await userEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(client.dismissUpdate).toHaveBeenCalledTimes(1);
    expect(client.applyUpdate).not.toHaveBeenCalled();
  });
});

describe('OfflineNotice', () => {
  it('says only public pages are available while offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<OfflineNotice />);
    expect(screen.getByRole('status').textContent).toMatch(/only the public pages/i);
    vi.restoreAllMocks();
  });
});
