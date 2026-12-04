// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalDataOwner } from '../../adapters/local/localDataOwner';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  useProtectedStores,
  type ProtectedStores,
} from '../../state';
import { W1, value } from '../../testing/cloudWorldFixtures';
import { TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { makeWorld } from '../../testing/repository-contract';
import { IntegrityNotice, integrityNoticeText } from './IntegrityNotice';

afterEach(cleanup);

const held: { stores: ProtectedStores | null } = { stores: null };
function Probe() {
  const stores = useProtectedStores();
  useEffect(() => {
    held.stores = stores;
  }, [stores]);
  return null;
}

describe('the integrity notice', () => {
  it('says what was found, that nothing was overwritten, and what to do', () => {
    expect(integrityNoticeText(1)).toContain('1 saved record in your account differ');
    expect(integrityNoticeText(3)).toContain('3 saved records');
    expect(integrityNoticeText(1)).toContain('Nothing was overwritten on either side');
    expect(integrityNoticeText(1)).toContain('export a backup first');
  });

  it('appears after a sync that finds a world whose content changed in the account', async () => {
    const backend = createFakeCloudBackend();
    const factory = new IDBFactory();
    const session = createSessionStore(sessionActions.authenticated(TEST_USER));
    const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
    render(
      <SessionStoreProvider store={session}>
        <ProtectedStoresProvider cloud={backend.cloud} localData={owner}>
          <ProtectedStoresGate>
            <Probe />
            <IntegrityNotice />
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    await waitFor(() => {
      expect(held.stores).not.toBeNull();
    });
    const stores = held.stores;
    if (!stores) throw new Error('no stores');
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await waitFor(() => {
      expect(backend.backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });
      expect(stores.sync.getState().pendingOperations).toBe(0);
    });
    await stores.syncNow?.();
    expect(screen.queryByTestId('integrity-notice')).toBeNull();
    backend.backend.tamper(
      'worlds',
      (r) => r.id === W1,
      () => ({ dataset_hash: `0x${'cd'.repeat(32)}` }),
    );
    await stores.syncNow?.();
    expect((await screen.findByTestId('integrity-notice')).textContent).toContain(
      'Nothing was overwritten on either side',
    );
    stores.destroy();
  });
});
