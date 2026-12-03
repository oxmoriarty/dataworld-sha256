// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  capacityActions,
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  useProtectedStores,
  type ProtectedStores,
} from '../../state';
import { PER_USER_WORDING } from '../../testing/capacityWording';
import { bigWorld, W1 } from '../../testing/cloudWorldFixtures';
import { TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { Header } from './Header';

// The administrator notice and the capacity notice in the shell (P16.13), against the in-repo fakes.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
});
beforeEach(() => {
  window.history.replaceState(null, '', '/app');
});
afterEach(cleanup);

const held: { bundle: ProtectedStores | null } = { bundle: null };
function Probe() {
  const stores = useProtectedStores();
  useEffect(() => {
    held.bundle = stores;
  }, [stores]);
  return null;
}
const current = (): ProtectedStores => {
  if (!held.bundle) throw new Error('no bundle');
  return held.bundle;
};

function setup(
  options: {
    cloud?: boolean;
    seed?: (b: ReturnType<typeof createFakeCloudBackend>['backend']) => void;
  } = {},
) {
  const fake = createFakeCloudBackend({ now: () => Date.UTC(2026, 0, 1) });
  options.seed?.(fake.backend);
  render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(TEST_USER))}>
      <ProtectedStoresProvider {...(options.cloud === false ? {} : { cloud: fake.cloud })}>
        <ProtectedStoresGate>
          <Probe />
          <Header variant="app" />
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  return { fake, user: userEvent.setup() };
}

describe('administrator notices (app_notices)', () => {
  it('shows an active notice from the project, as text', async () => {
    setup({
      seed: (b) => {
        b.seed('app_notices', {
          message: 'Storage is nearly full. Please remove data you no longer need. <b>x</b>',
          severity: 'warning',
        });
        b.seed('app_notices', { message: 'Retired notice', active: false });
      },
    });
    const list = await screen.findByRole('list', {
      name: 'Notices from the project administrator',
    });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain('Warning: Storage is nearly full.');
    // markup in a notice is text, never HTML
    expect(items[0]?.textContent).toContain('<b>x</b>');
    expect(items[0]?.querySelector('b')).toBeNull();
    expect(screen.queryByText('Retired notice')).toBeNull();
  });

  it('shows nothing when no notice is active, when cloud worlds are off, or when the read fails', async () => {
    setup();
    await waitFor(() => {
      expect(current().world.getState().status).toBeDefined();
    });
    expect(
      screen.queryByRole('list', { name: 'Notices from the project administrator' }),
    ).toBeNull();
    cleanup();

    setup({
      cloud: false,
      seed: (b) => {
        b.seed('app_notices', { message: 'hidden' });
      },
    });
    expect(screen.queryByText('hidden')).toBeNull();
    cleanup();

    const t = createFakeCloudBackend({ now: () => Date.UTC(2026, 0, 1) });
    t.backend.seed('app_notices', { message: 'not shown on failure' });
    t.backend.failNext({
      table: 'app_notices',
      operation: 'select',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    render(
      <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(TEST_USER))}>
        <ProtectedStoresProvider cloud={t.cloud}>
          <ProtectedStoresGate>
            <Header variant="app" />
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    await waitFor(() => {
      expect(t.backend.calls.some((c) => c.table === 'app_notices')).toBe(true);
    });
    expect(screen.queryByText('not shown on failure')).toBeNull();
  });

  it('lists at most three notices and counts the rest', async () => {
    setup({
      seed: (b) => {
        for (let i = 1; i <= 5; i += 1)
          b.seed('app_notices', { message: `Notice number ${String(i)}` });
      },
    });
    const list = await screen.findByRole('list', {
      name: 'Notices from the project administrator',
    });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(list.textContent).toContain('2 more notice(s).');
  });
});

describe('capacity notice', () => {
  it('appears when the platform refuses a write, with the message and the three actions', async () => {
    const { fake, user } = setup();
    await waitFor(() => {
      expect(held.bundle).not.toBeNull();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    fake.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 405,
      error: {
        code: '25006',
        message: 'cannot execute INSERT in a read-only transaction',
        details: '',
        hint: '',
      },
    });
    await act(async () => {
      await current().repositories.worlds.createWorld(bigWorld(3, 0, W1));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The cloud storage for this app is full.');
    expect(alert.textContent).not.toMatch(PER_USER_WORDING);
    expect(within(alert).getByRole('link', { name: 'Export backup' }).getAttribute('href')).toBe(
      '/app/backup',
    );
    expect(
      within(alert)
        .getByRole('link', { name: 'Delete data I no longer need' })
        .getAttribute('href'),
    ).toBe('/app/account');

    // Retry clears the notice; if the platform is still full the next refusal brings it back.
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    fake.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 405,
      error: { code: '25006', message: 'read-only transaction', details: '', hint: '' },
    });
    await act(async () => {
      await current().repositories.worlds.createWorld(bigWorld(3, 0, W1));
    });
    await screen.findByRole('alert');
  });

  it('does not offer "Delete data" for a restriction that is not about space', async () => {
    setup();
    await waitFor(() => {
      expect(held.bundle).not.toBeNull();
    });
    act(() => {
      capacityActions.report(current().capacity, 'service');
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('hosting plan');
    expect(within(alert).queryByRole('link', { name: 'Delete data I no longer need' })).toBeNull();
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('shows no capacity notice when cloud worlds are off', async () => {
    setup({ cloud: false });
    await waitFor(() => {
      expect(held.bundle).not.toBeNull();
    });
    act(() => {
      capacityActions.report(current().capacity, 'space');
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('has no axe violations with both notices showing', async () => {
    setup({
      seed: (b) => {
        b.seed('app_notices', { message: 'Storage is nearly full.', severity: 'warning' });
      },
    });
    await screen.findByRole('list', { name: 'Notices from the project administrator' });
    act(() => {
      capacityActions.report(current().capacity, 'space');
    });
    await screen.findByRole('alert');
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
