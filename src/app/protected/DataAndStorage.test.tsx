// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalDataOwner, type StorageManagerLike } from '../../adapters/local/localDataOwner';
import { STORE } from '../../adapters/local/schema';
import {
  createSessionStore,
  ProtectedStoresProvider,
  sessionActions,
  SessionStoreProvider,
  useOptionalProtectedStores,
  type SessionState,
} from '../../state';
import { LocalDataProvider } from '../auth/LocalDataContext';
import { DataAndStoragePanel } from './DataAndStorage';

afterEach(cleanup);

const names = async (f: IDBFactory) => (await f.databases()).map((d) => d.name);

function Probe({ onBundle }: { onBundle: (id: object | null) => void }) {
  onBundle(useOptionalProtectedStores());
  return null;
}

async function setup(
  state: SessionState,
  options: { storage?: StorageManagerLike; outbox?: number; foreign?: boolean } = {},
) {
  const factory = new IDBFactory();
  const session = createSessionStore(state);
  const owner = createLocalDataOwner({
    session,
    factory: () => factory,
    isOnline: () => true,
    storage: () => options.storage,
  });
  owner.start();
  const userId = 'userId' in state ? state.userId : 'A';
  const db = await owner.open(userId);
  if (db.kind !== 'indexeddb') throw new Error('expected IndexedDB');
  await db.db.put(STORE.worlds, { id: 'w1' });
  for (let i = 0; i < (options.outbox ?? 0); i += 1) {
    await db.db.add(STORE.outbox, { id: `op-${String(i)}`, userId, state: 'pending' });
  }
  if (options.foreign) {
    await new Promise<void>((resolve) => {
      const request = factory.open('dataworld:other-person', 1);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  }
  let bundle: object | null = null;
  render(
    <SessionStoreProvider store={session}>
      <ProtectedStoresProvider>
        <LocalDataProvider localData={owner}>
          <Probe
            onBundle={(b) => {
              bundle = b;
            }}
          />
          <DataAndStoragePanel />
        </LocalDataProvider>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  return { factory, session, owner, user: userEvent.setup(), bundle: () => bundle };
}

describe('Data and Storage panel', () => {
  it('states that the cache is unencrypted, not a backup and may be evicted', async () => {
    await setup(sessionActions.authenticated('A'));
    expect(screen.getByText(/unencrypted browser storage/)).toBeTruthy();
    expect(screen.getByText(/not a backup/)).toBeTruthy();
    expect(screen.getByText(/the browser may remove it/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/delete(d)? from the cloud/i);
  });

  it('Clear local data asks first, deletes only this device data, and resets the in-memory stores', async () => {
    const s = await setup(sessionActions.authenticated('A'));
    const before = s.bundle();
    await s.user.click(screen.getByRole('button', { name: 'Clear local data' }));
    const box = within(await screen.findByRole('dialog', { name: 'Clear local data' }));
    expect(await names(s.factory)).toEqual(['dataworld:A']);
    await s.user.click(box.getByRole('button', { name: 'Confirm clear local data' }));
    await waitFor(() => {
      expect(screen.getByText(/Local data on this device was cleared/)).toBeTruthy();
    });
    expect(screen.getByText(/Your cloud data was not changed/)).toBeTruthy();
    expect(await names(s.factory)).toEqual([]);
    expect(s.bundle()).not.toBe(before);
    expect(s.bundle()).not.toBeNull();
  });

  it('is available and warns about the outbox, with a disabled Export backup', async () => {
    const s = await setup(sessionActions.authenticated('A'), { outbox: 2 });
    await s.user.click(screen.getByRole('button', { name: 'Clear local data' }));
    const box = within(await screen.findByRole('dialog', { name: 'Clear local data' }));
    expect(box.getByText(/not synced to the cloud yet/)).toBeTruthy();
    expect(box.getByRole<HTMLButtonElement>('button', { name: 'Export backup' }).disabled).toBe(
      true,
    );
    expect(box.getByText(/Backup export is not available in this version yet/)).toBeTruthy();
    await s.user.click(box.getByRole('button', { name: 'Cancel' }));
    expect(await names(s.factory)).toEqual(['dataworld:A']);
    await s.user.click(screen.getByRole('button', { name: 'Clear local data' }));
    await s.user.click(
      within(await screen.findByRole('dialog', { name: 'Clear local data' })).getByRole('button', {
        name: 'Clear anyway',
      }),
    );
    await waitFor(async () => {
      expect(await names(s.factory)).toEqual([]);
    });
  });

  it('needs the explicit confirmation while the cloud is unreachable', async () => {
    const s = await setup(sessionActions.authenticatedOffline('A'));
    await s.user.click(screen.getByRole('button', { name: 'Clear local data' }));
    const box = within(await screen.findByRole('dialog', { name: 'Clear local data' }));
    const confirm = box.getByRole<HTMLButtonElement>('button', {
      name: 'Confirm clear local data',
    });
    expect(confirm.disabled).toBe(true);
    await s.user.click(box.getByRole('checkbox', { name: /I understand/ }));
    await s.user.click(confirm);
    await waitFor(async () => {
      expect(await names(s.factory)).toEqual([]);
    });
  });

  describe('foreign data notice', () => {
    it('shows no notice without another account database', async () => {
      await setup(sessionActions.authenticated('A'));
      expect(screen.queryByText(/another account/)).toBeNull();
    });

    it('shows a neutral notice without names, ids or counts, and deletes on confirmation', async () => {
      const s = await setup(sessionActions.authenticated('A'), { foreign: true });
      const notice = await screen.findByText('Data from another account is stored on this device.');
      expect(notice.closest('[role="note"]')?.textContent).not.toMatch(/other-person|\d/);
      await s.user.click(screen.getByRole('button', { name: 'Delete data from another account' }));
      expect(await names(s.factory)).toContain('dataworld:other-person');
      await s.user.click(
        screen.getByRole('button', { name: 'Confirm delete of the other account data' }),
      );
      await waitFor(async () => {
        expect(await names(s.factory)).toEqual(['dataworld:A']);
      });
      expect(screen.queryByText('Data from another account is stored on this device.')).toBeNull();
    });
  });

  describe('storage usage and persistence', () => {
    it('shows usage and quota', async () => {
      await setup(sessionActions.authenticated('A'), {
        storage: {
          estimate: () => Promise.resolve({ usage: 2048, quota: 10 * 1024 * 1024 }),
          persisted: () => Promise.resolve(false),
        },
      });
      await waitFor(() => {
        expect(screen.getByTestId('storage-usage').textContent).toBe('2.0 KB of 10 MB');
      });
      expect(screen.getByTestId('storage-persisted').textContent).toBe('not granted');
    });

    it('claims success only when the browser grants', async () => {
      const persist = vi.fn(() => Promise.resolve(false));
      const s = await setup(sessionActions.authenticated('A'), { storage: { persist } });
      await s.user.click(screen.getByRole('button', { name: 'Ask the browser to keep this data' }));
      expect(await screen.findByText(/did not grant persistent storage/)).toBeTruthy();
      expect(screen.getByTestId('storage-persisted').textContent).toBe('not granted');
      expect(screen.queryByText(/agreed to keep/)).toBeNull();
      persist.mockResolvedValue(true);
      await s.user.click(screen.getByRole('button', { name: 'Ask the browser to keep this data' }));
      expect(await screen.findByText(/agreed to keep/)).toBeTruthy();
      expect(screen.getByTestId('storage-persisted').textContent).toBe('granted');
    });

    it('says so when the browser has no persistent storage', async () => {
      const s = await setup(sessionActions.authenticated('A'));
      await s.user.click(screen.getByRole('button', { name: 'Ask the browser to keep this data' }));
      expect(await screen.findByText(/does not offer persistent storage/)).toBeTruthy();
      expect(screen.getByTestId('storage-persisted').textContent).toBe('not granted');
    });
  });

  it('has no axe violations with the clear dialog open', async () => {
    const s = await setup(sessionActions.authenticated('A'), { outbox: 1, foreign: true });
    await screen.findByText('Data from another account is stored on this device.');
    await s.user.click(screen.getByRole('button', { name: 'Clear local data' }));
    await screen.findByRole('dialog', { name: 'Clear local data' });
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Clear local data while another tab holds the database', () => {
  /** A connection that ignores `versionchange`, as a stuck second tab would. */
  function hold(factory: IDBFactory, name: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('open failed'));
      };
    });
  }

  async function clear(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Clear local data' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm clear local data' }));
  }

  it('says it is waiting, never claims success, and reports the clear once the other tab lets go', async () => {
    const { factory, user } = await setup(sessionActions.authenticated('A'));
    const holder = await hold(factory, 'dataworld:A');
    await clear(user);
    const blocked =
      'Another tab is still using this data. It will be cleared when that tab closes.';
    expect(await screen.findByText(blocked)).toBeTruthy();
    expect(screen.queryByText(/Local data on this device was cleared/)).toBeNull();
    expect(await names(factory)).toEqual(['dataworld:A']);
    // While it waits, the action is not offered again.
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Clear local data' }).disabled,
    ).toBe(true);

    holder.close();
    expect(await screen.findByText(/Local data on this device was cleared/)).toBeTruthy();
    expect(screen.queryByText(blocked)).toBeNull();
    expect(await names(factory)).toEqual([]);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Clear local data' }).disabled,
    ).toBe(false);
  });
});

describe('a blocked clear that ends after the user is gone', () => {
  const blockedClear = async () => {
    const ctx = await setup(sessionActions.authenticated('A'));
    const holder = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = ctx.factory.open('dataworld:A', 1);
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('open failed'));
      };
    });
    await ctx.user.click(screen.getByRole('button', { name: 'Clear local data' }));
    await ctx.user.click(await screen.findByRole('button', { name: 'Confirm clear local data' }));
    await screen.findByText(/Another tab is still using this data/);
    return { ...ctx, holder };
  };

  it('does not reset the stores of the next user when the signed-in user changed', async () => {
    const { session, holder, bundle, factory } = await blockedClear();
    const before = bundle();
    expect(before).not.toBeNull();
    session.setState(sessionActions.authenticated('B'));
    await waitFor(() => {
      expect(bundle()).not.toBe(before);
    });
    const forB = bundle();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    holder.close();
    await waitFor(async () => {
      expect(await names(factory)).toEqual([]);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bundle()).toBe(forB);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('does nothing when the panel is gone', async () => {
    const { holder, factory } = await blockedClear();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cleanup();
    holder.close();
    await waitFor(async () => {
      expect(await names(factory)).toEqual([]);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('browser without a database list', () => {
  it('shows an accurate limitation instead of silently showing no other accounts', async () => {
    const { factory } = await setup(sessionActions.authenticated('A'));
    cleanup();
    (factory as unknown as { databases?: unknown }).databases = undefined;
    const session = createSessionStore(sessionActions.authenticated('A'));
    const owner = createLocalDataOwner({ session, factory: () => factory, isOnline: () => true });
    render(
      <SessionStoreProvider store={session}>
        <ProtectedStoresProvider>
          <LocalDataProvider localData={owner}>
            <DataAndStoragePanel />
          </LocalDataProvider>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    expect(
      await screen.findByText(/cannot list the local data of other accounts on this device/),
    ).toBeTruthy();
    expect(screen.queryByText('Data from another account is stored on this device.')).toBeNull();
  });

  it('does not show the limitation where the list works', async () => {
    await setup(sessionActions.authenticated('A'));
    await waitFor(() => {
      expect(screen.queryByText(/cannot list the local data/)).toBeNull();
    });
  });
});
