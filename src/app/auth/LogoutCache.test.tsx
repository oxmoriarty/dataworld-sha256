// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalDataOwner } from '../../adapters/local/localDataOwner';
import { STORE } from '../../adapters/local/schema';
import { err, ok } from '../../core/result';
import { authFailure, type AuthResult, type LogoutScope } from '../../services/auth';
import {
  createSessionStore,
  sessionActions,
  SessionStoreProvider,
  type SessionState,
} from '../../state';
import { LocalDataProvider } from './LocalDataContext';
import { LogoutControls } from './LogoutControls';
import { LogoutProvider } from './SessionActionsContext';

afterEach(cleanup);

const names = async (f: IDBFactory) => (await f.databases()).map((d) => d.name);

async function setup(state: SessionState, options: { outbox?: number; stored?: boolean } = {}) {
  const factory = new IDBFactory();
  const session = createSessionStore(state);
  const owner = createLocalDataOwner({
    session,
    factory: () => factory,
    isOnline: () => true,
    clearRuntimeCaches: () => Promise.resolve(),
  });
  owner.start();
  const userId =
    state.status === 'authenticated' || state.status === 'authenticated-offline'
      ? state.userId
      : 'A';
  if (options.stored !== false) {
    const db = await owner.open(userId);
    if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
    await db.db.put(STORE.worlds, { id: 'w1' });
    for (let i = 0; i < (options.outbox ?? 0); i += 1) {
      await db.db.add(STORE.outbox, { id: `op-${String(i)}`, userId, state: 'pending' });
    }
  }
  const databasesAtLogout: (string | undefined)[][] = [];
  const logout = vi.fn<(scope: LogoutScope) => Promise<AuthResult<void>>>(async () => {
    databasesAtLogout.push(await names(factory));
    session.setState(sessionActions.unauthenticated());
    return ok(undefined);
  });
  render(
    <SessionStoreProvider store={session}>
      <LocalDataProvider localData={owner}>
        <LogoutProvider logout={logout}>
          <LogoutControls tone="on-light" />
        </LogoutProvider>
      </LocalDataProvider>
    </SessionStoreProvider>,
  );
  return { factory, session, owner, logout, databasesAtLogout, user: userEvent.setup() };
}

const dialog = () => screen.findByRole('dialog', { name: 'Sign out and local data' });

describe('logout and the local cache', () => {
  it('signs out directly when nothing is stored for this user', async () => {
    const s = await setup(sessionActions.authenticated('A'), { stored: false });
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(s.logout).toHaveBeenCalledExactlyOnceWith('local');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await names(s.factory)).toEqual([]);
  });

  it('purges by default after confirmation, and before the session ends', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    const box = within(await dialog());
    expect(
      box.getByRole<HTMLInputElement>('checkbox', { name: /Keep data on this device/ }).checked,
    ).toBe(false);
    expect(s.logout).not.toHaveBeenCalled();
    await s.user.click(box.getByRole('button', { name: 'Sign out and remove data' }));
    await waitFor(() => {
      expect(s.logout).toHaveBeenCalledExactlyOnceWith('local');
    });
    expect(s.databasesAtLogout).toEqual([[]]);
    expect(await names(s.factory)).toEqual([]);
  });

  it('keeps the database sealed when the option is chosen', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    const box = within(await dialog());
    await s.user.click(box.getByRole('checkbox', { name: /Keep data on this device/ }));
    await s.user.click(box.getByRole('button', { name: 'Sign out and keep data' }));
    await waitFor(() => {
      expect(s.logout).toHaveBeenCalledExactlyOnceWith('local');
    });
    expect(await names(s.factory)).toEqual(['dataworld:A']);
  });

  it('Cancel leaves the user signed in with the data in place', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    await s.user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.logout).not.toHaveBeenCalled();
    expect(await names(s.factory)).toEqual(['dataworld:A']);
  });

  it('offers no backup export when the outbox is empty and the cloud is reachable', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    const box = within(await dialog());
    expect(box.queryByRole('button', { name: 'Export backup' })).toBeNull();
    expect(box.queryByText(/not synced to the cloud/)).toBeNull();
  });

  describe('outbox warning', () => {
    it('warns, offers a labelled disabled Export backup, and never discards without Log out anyway', async () => {
      const s = await setup(sessionActions.authenticated('A'), { outbox: 2 });
      await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
      const box = within(await dialog());
      expect(box.getByText(/not synced to the cloud yet/)).toBeTruthy();
      const exportButton = box.getByRole<HTMLButtonElement>('button', { name: 'Export backup' });
      expect(exportButton.disabled).toBe(true);
      expect(exportButton.getAttribute('aria-describedby')).toBeTruthy();
      expect(box.getByText(/Backup export is not available in this version yet/)).toBeTruthy();
      expect(box.getByRole('link', { name: 'Backup & Data' }).getAttribute('href')).toBe(
        '/app/backup',
      );
      expect(box.queryByRole('button', { name: 'Sign out and remove data' })).toBeNull();
      expect(s.logout).not.toHaveBeenCalled();
      expect(await names(s.factory)).toEqual(['dataworld:A']);

      await s.user.click(box.getByRole('button', { name: 'Log out anyway' }));
      await waitFor(() => {
        expect(s.logout).toHaveBeenCalledExactlyOnceWith('local');
      });
      expect(await names(s.factory)).toEqual([]);
    });

    it('Cancel discards nothing', async () => {
      const s = await setup(sessionActions.authenticated('A'), { outbox: 1 });
      await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
      await s.user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }));
      expect(s.logout).not.toHaveBeenCalled();
      const db = await s.owner.open('A');
      if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
      expect(await db.db.count(STORE.outbox)).toBe(1);
    });

    it('sign out of all devices goes through the same dialog', async () => {
      const s = await setup(sessionActions.authenticated('A'), { outbox: 1 });
      await s.user.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
      await s.user.click(screen.getByRole('button', { name: 'Confirm sign out of all devices' }));
      expect(s.logout).not.toHaveBeenCalled();
      await s.user.click(within(await dialog()).getByRole('button', { name: 'Log out anyway' }));
      await waitFor(() => {
        expect(s.logout).toHaveBeenCalledExactlyOnceWith('global');
      });
    });
  });

  describe('cloud unreachable', () => {
    it.each([
      ['authenticated-offline', sessionActions.authenticatedOffline('A')],
      ['cloud unavailable', sessionActions.authenticatedOffline('A', true)],
    ])(
      'defaults to keep (sealed) when %s and offers a disabled Export backup',
      async (_n, state) => {
        const s = await setup(state);
        await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
        const box = within(await dialog());
        expect(box.getByText(/cannot be downloaded again until the cloud returns/)).toBeTruthy();
        expect(
          box.getByRole<HTMLInputElement>('checkbox', {
            name: /Keep data on this device \(sealed\)/,
          }).checked,
        ).toBe(true);
        expect(box.getByRole<HTMLButtonElement>('button', { name: 'Export backup' }).disabled).toBe(
          true,
        );
        expect(box.getByText(/Backup export is not available in this version yet/)).toBeTruthy();
        await s.user.click(box.getByRole('button', { name: 'Sign out and keep data' }));
        await waitFor(() => {
          expect(s.logout).toHaveBeenCalledOnce();
        });
        expect(await names(s.factory)).toEqual(['dataworld:A']);
      },
    );

    it('purges only after the separate explicit confirmation', async () => {
      const s = await setup(sessionActions.authenticatedOffline('A'));
      await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
      const box = within(await dialog());
      await s.user.click(box.getByRole('checkbox', { name: /Keep data on this device/ }));
      const remove = box.getByRole<HTMLButtonElement>('button', {
        name: 'Sign out and remove data',
      });
      expect(remove.disabled).toBe(true);
      await s.user.click(remove);
      expect(s.logout).not.toHaveBeenCalled();
      expect(await names(s.factory)).toEqual(['dataworld:A']);

      await s.user.click(
        box.getByRole('checkbox', {
          name: /I understand that cached worlds cannot be downloaded again/,
        }),
      );
      expect(remove.disabled).toBe(false);
      await s.user.click(remove);
      await waitFor(() => {
        expect(s.logout).toHaveBeenCalledOnce();
      });
      expect(await names(s.factory)).toEqual([]);
    });
  });

  it('aborts with a message when the session ended while the dialog was open', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    const box = within(await dialog());
    s.session.setState(sessionActions.unauthenticated());
    await s.user.click(box.getByRole('button', { name: 'Sign out and remove data' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/session already ended/);
    expect(s.logout).not.toHaveBeenCalled();
    expect(await names(s.factory)).toEqual(['dataworld:A']);
  });

  it('says so when the sign-out fails after the data was removed', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    s.logout.mockResolvedValueOnce(err(authFailure('network')));
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    await s.user.click(
      within(await dialog()).getByRole('button', { name: 'Sign out and remove data' }),
    );
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('already removed'),
    );
    expect(await names(s.factory)).toEqual([]);
  });

  it('has no axe violations in the dialog', async () => {
    const s = await setup(sessionActions.authenticatedOffline('A'), { outbox: 1 });
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    await dialog();
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('logout while another tab holds the database', () => {
  it('uses the same accurate wording as Clear local data, stays signed in and does not claim removal', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    // A second connection that does not close when asked.
    const holder = await new Promise<IDBDatabase>((resolve) => {
      const request = s.factory.open('dataworld:A', 1);
      request.onsuccess = () => {
        resolve(request.result);
      };
    });
    await s.user.click(screen.getByRole('button', { name: 'Sign out' }));
    const box = within(await dialog());
    await s.user.click(box.getByRole('button', { name: 'Sign out and remove data' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'Another tab is still using this data. It will be cleared when that tab closes. You are still signed in.',
    );
    expect(s.logout).not.toHaveBeenCalled();
    expect(s.session.getState().status).toBe('authenticated');
    holder.close();
    await waitFor(async () => {
      expect(await names(s.factory)).toEqual([]);
    });
  });
});
