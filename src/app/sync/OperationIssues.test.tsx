// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
import { OperationIssues } from './OperationIssues';

afterEach(cleanup);

const held: { stores: ProtectedStores | null } = { stores: null };
const current = (): ProtectedStores => {
  if (!held.stores) throw new Error('no stores');
  return held.stores;
};
function Probe() {
  const stores = useProtectedStores();
  useEffect(() => {
    held.stores = stores;
  }, [stores]);
  return null;
}

function mount() {
  const backend = createFakeCloudBackend();
  const factory = new IDBFactory();
  const session = createSessionStore(sessionActions.authenticated(TEST_USER));
  const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
  render(
    <SessionStoreProvider store={session}>
      <ProtectedStoresProvider cloud={backend.cloud} localData={owner}>
        <ProtectedStoresGate>
          <Probe />
          <OperationIssues />
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
  return backend;
}

describe('changes that need attention', () => {
  it('names the problem, offers retry, and discards only after saying what is lost', async () => {
    const user = userEvent.setup();
    const backend = mount();
    backend.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 403,
      error: { code: '42501', message: 'denied', details: '', hint: '' },
    });
    await waitFor(() => {
      expect(held.stores).not.toBeNull();
    });
    value(await current().repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const issue = await screen.findByTestId('operation-issue');
    expect(issue.textContent).toContain('Saving a new world did not reach your account.');
    expect(issue.textContent).toContain('Your account refused this change.');
    expect(issue.textContent).toContain('3 later changes are waiting for it.');
    expect(issue.textContent).toContain('It is saved on this device.');

    await user.click(within(issue).getByRole('button', { name: 'Discard…' }));
    const confirm = await screen.findByTestId('issue-discard-confirm');
    expect(confirm.textContent).toContain('1 new world saved only on this device');
    expect(confirm.textContent).toContain('not sent to your account');
    // Nothing was removed yet.
    expect(value(await current().repositories.worlds.getWorld(W1)).id).toBe(W1);
    await user.click(within(confirm).getByRole('button', { name: 'Keep them' }));
    expect(screen.queryByTestId('issue-discard-confirm')).toBeNull();

    await user.click(within(issue).getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(backend.backend.rows('worlds')).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('operation-issue')).toBeNull();
    });
  });

  it('removes the change and the world only after the second click', async () => {
    const user = userEvent.setup();
    const backend = mount();
    backend.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 403,
      error: { code: '42501', message: 'denied', details: '', hint: '' },
    });
    await waitFor(() => {
      expect(held.stores).not.toBeNull();
    });
    value(await current().repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const issue = await screen.findByTestId('operation-issue');
    await user.click(within(issue).getByRole('button', { name: 'Discard…' }));
    await user.click(await screen.findByRole('button', { name: 'Discard and lose these changes' }));
    await waitFor(() => {
      expect(screen.queryByTestId('operation-issue')).toBeNull();
    });
    expect((await current().repositories.worlds.getWorld(W1)).ok).toBe(false);
    expect(backend.backend.rows('worlds')).toHaveLength(0);
  });
});
