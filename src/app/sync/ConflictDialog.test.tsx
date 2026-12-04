// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { IDBFactory } from 'fake-indexeddb';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalDataOwner } from '../../adapters/local/localDataOwner';
import type { ConflictView } from '../../services/sync/conflicts';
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
import { makeScenario, makeWorld } from '../../testing/repository-contract';
import { CONFLICT_CHOICES, ConflictDialog, SyncConflicts, conflictIntro } from './ConflictDialog';

afterEach(cleanup);

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const worldView: ConflictView = {
  seq: 1,
  subject: 'world',
  id: W1,
  worldId: W1,
  name: 'Plant A',
  cloudRevision: 2,
  canKeepBoth: false,
  fields: [
    { label: 'Name', mine: 'Plant A', cloud: 'Plant B', differs: true },
    { label: 'Description', mine: 'none', cloud: 'none', differs: false },
  ],
};

describe('the conflict dialog', () => {
  it('shows both versions and offers the two choices for a world', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const { container } = render(
      <ConflictDialog view={worldView} busy={false} failure={null} onChoose={onChoose} />,
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(conflictIntro(worldView))).toBeTruthy();
    expect(within(dialog).getByRole('columnheader', { name: 'This device' })).toBeTruthy();
    expect(within(dialog).getByRole('columnheader', { name: 'Your account' })).toBeTruthy();
    expect(within(dialog).getByRole('cell', { name: 'Plant B' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: CONFLICT_CHOICES.both.label })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    await user.click(screen.getByRole('button', { name: 'Use cloud version' }));
    expect(onChoose.mock.calls).toEqual([['mine'], ['cloud']]);
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('offers "Keep both" for a scenario, and says what each choice does', () => {
    render(
      <ConflictDialog
        view={{ ...worldView, subject: 'scenario', canKeepBoth: true }}
        busy={false}
        failure="Nothing was changed."
        onChoose={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Keep both' })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain(CONFLICT_CHOICES.cloud.effect);
    expect(screen.getByRole('alert').textContent).toBe('Nothing was changed.');
  });
});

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

describe('settling a conflict from the app', () => {
  it('shows the held scenario, keeps both versions on request and empties the queue', async () => {
    const user = userEvent.setup();
    const backend = createFakeCloudBackend();
    const factory = new IDBFactory();
    const session = createSessionStore(sessionActions.authenticated(TEST_USER));
    const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
    render(
      <SessionStoreProvider store={session}>
        <ProtectedStoresProvider cloud={backend.cloud} localData={owner}>
          <ProtectedStoresGate>
            <Probe />
            <SyncConflicts />
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    await waitFor(() => {
      expect(held.stores).not.toBeNull();
    });
    const stores = current();
    value(await stores.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(
      await stores.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })),
    );
    await vi.waitFor(() => {
      expect(backend.backend.rows('scenarios')).toHaveLength(1);
    });
    await vi.waitFor(() => {
      expect(stores.sync.getState().pendingOperations).toBe(0);
    });
    // Another device changes the scenario in the account.
    const other = backend.cloud.forUser(TEST_USER);
    value(
      await other.repositories.scenarios.updateScenario(S1, { name: 'From the other device' }, 1),
    );
    value(await stores.repositories.scenarios.updateScenario(S1, { name: 'From this device' }, 1));

    const dialog = await screen.findByTestId('conflict-dialog');
    expect(dialog.textContent).toContain('From the other device');
    expect(dialog.textContent).toContain('From this device');
    await user.click(within(dialog).getByRole('button', { name: 'Keep both' }));
    await waitFor(() => {
      expect(screen.queryByTestId('conflict-dialog')).toBeNull();
    });
    await vi.waitFor(() => {
      expect(
        backend.backend
          .rows('scenarios')
          .map((r) => r.name)
          .sort(),
      ).toEqual(['From the other device', 'From this device (my copy)']);
    });
    stores.destroy();
  });
});
