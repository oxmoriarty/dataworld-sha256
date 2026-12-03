// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewWorld } from '../../core/model/types';
import { canonicalize } from '../../core/events';
import { SAMPLE_SOURCE_LABEL } from '../../services/importer/loadSample';
import { ACCOUNT_UNAFFECTED, ON_CHAIN_NOTICE } from '../../services/storage/deletionWording';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  summarizeWorld,
  useProtectedStores,
  worldActions,
  type ProtectedStores,
} from '../../state';
import { bigWorld, W1, W2, value } from '../../testing/cloudWorldFixtures';
import { TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { eventHashOf, makeEvent } from '../../testing/repository-contract';
import { Header } from '../shell/Header';
import { LOCATION_LABEL } from './LocationBadge';

// World switcher with cloud worlds (P16.12) against the in-repo fakes. The fakes restate the
// migrations; the live behaviour is listed in docs/pending-live-checks.md.
const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const T0 = Date.UTC(2026, 0, 1);
const SAMPLE_NAME = 'Synthetic demo data: smartphone supply chain';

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

const sampleWorld = (): NewWorld => ({
  ...bigWorld(3, 0, S1),
  name: SAMPLE_NAME,
  sourceLabel: SAMPLE_SOURCE_LABEL,
  isSynthetic: true,
});

/** Cloud mode: a fake project, optionally holding worlds before the app starts. */
async function setup(
  options: {
    cloudWorlds?: NewWorld[];
    cloud?: boolean;
    fake?: ReturnType<typeof createFakeCloudBackend>;
  } = {},
) {
  const fake =
    options.fake ??
    createFakeCloudBackend({
      now: () => T0,
      sha256: (b) =>
        b
          .text()
          .then((t) => (t.length.toString(16).padStart(2, '0') + 'ab').repeat(16).slice(0, 64)),
    });
  const session = fake.cloud.forUser(TEST_USER);
  for (const w of options.cloudWorlds ?? [])
    value(await session.repositories.worlds.createWorld(w));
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
  return { fake, user: userEvent.setup(), session };
}

async function addSample() {
  const created = value(await current().repositories.worlds.createWorld(sampleWorld()));
  act(() => {
    worldActions.addWorld(current().world, summarizeWorld(created), 'sample');
  });
}

async function openManager(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^World:/ }));
  await user.click(screen.getByRole('button', { name: 'Manage worlds' }));
}

describe('cloud worlds in the switcher', () => {
  it('lists the account’s worlds at start and labels them as cloud worlds', async () => {
    const { user } = await setup({ cloudWorlds: [bigWorld(3, 0, W1), bigWorld(2, 0, W2)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(2);
    });
    await user.click(screen.getByRole('button', { name: /^World:/ }));
    const items = within(screen.getByRole('list', { name: 'Worlds' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    for (const item of items) expect(item.textContent).toContain(LOCATION_LABEL['cloud-synced']);
  });

  it('shows the sample as session-only until a copy is saved, and saves a copy on request', async () => {
    const { user, fake } = await setup();
    await addSample();
    await openManager(user);
    const manager = within(screen.getByRole('region', { name: 'Manage worlds' }));
    const row = manager.getByText(SAMPLE_NAME).closest('li');
    expect(row?.textContent).toContain(LOCATION_LABEL.sample);
    expect(row?.textContent).toContain('Synthetic data');
    expect(fake.backend.rows('worlds')).toHaveLength(0);

    await user.click(
      within(row as HTMLElement).getByRole('button', { name: 'Save a copy to my account' }),
    );
    await screen.findByText(/A copy of the sample was saved to your account/);
    const stored = fake.backend.rows('worlds');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      name: SAMPLE_NAME,
      is_synthetic: true,
      source_label: 'Sample copy',
      entity_count: 3,
    });
    // both are listed: the sample (session) and its copy (cloud), and the copy is selected
    const items = current().world.getState().worlds;
    expect(items.map((i) => i.location)).toEqual(['sample', 'cloud-synced']);
    expect(items[1]?.summary.isSynthetic).toBe(true);
    expect(current().world.getState().activeWorldId).toBe(items[1]?.summary.id);
    // one copy per click: the button is gone for this session's sample
    expect(screen.queryByRole('button', { name: 'Save a copy to my account' })).toBeNull();
  });

  it('offers a copy only for the sample, and only when cloud worlds are on', async () => {
    const { user } = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await openManager(user);
    expect(screen.queryByRole('button', { name: 'Save a copy to my account' })).toBeNull();
    cleanup();

    await setup({ cloud: false });
    await addSample();
    await openManager(userEvent.setup());
    expect(screen.queryByRole('button', { name: 'Save a copy to my account' })).toBeNull();
  });

  it('keeps the sample and says so when the copy cannot be saved', async () => {
    const { user, fake } = await setup();
    await addSample();
    await openManager(user);
    fake.backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    await user.click(screen.getByRole('button', { name: 'Save a copy to my account' }));
    await screen.findByText(
      /The copy was not saved to your account\. The sample is still open here/,
    );
    expect(fake.backend.rows('worlds')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Save a copy to my account' })).toBeTruthy();
  });

  it('offers a retry when the cloud list cannot be loaded', async () => {
    const fake = createFakeCloudBackend({ now: () => T0 });
    value(await fake.cloud.forUser(TEST_USER).repositories.worlds.createWorld(bigWorld(3, 0, W1)));
    fake.backend.failNext({
      table: 'worlds',
      operation: 'select',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const { user } = await setup({ fake });
    await waitFor(() => {
      expect(current().world.getState().status).toBe('error');
    });
    await user.click(screen.getByRole('button', { name: /^World:/ }));
    await user.click(screen.getByRole('button', { name: 'Manage worlds' }));
    await screen.findByText('Your cloud worlds could not be loaded.');
    await user.click(screen.getByRole('button', { name: 'Try loading again' }));
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    expect(current().world.getState().status).toBe('ready');
  });
});

describe('rename', () => {
  it('renames a cloud world, updates the list and bumps the revision', async () => {
    const { user, fake } = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await user.click(screen.getByRole('button', { name: /^World:/ }));
    await user.click(screen.getByRole('button', { name: 'Manage worlds' }));
    const rename = await screen.findByRole('button', { name: /^Rename /, hidden: false });
    await user.click(rename);
    const input = screen.getByLabelText(/^New name for/);
    await user.clear(input);
    await user.type(input, '  Plant network  ');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await screen.findByText('The world is now called “Plant network”.');
    expect(fake.backend.rows('worlds')[0]).toMatchObject({ name: 'Plant network', revision: 2 });
    expect(current().world.getState().worlds[0]?.summary).toMatchObject({
      name: 'Plant network',
      revision: 2,
    });
  });

  it('rejects an empty or over-long name before sending anything', async () => {
    const { user, fake } = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await openManager(user);
    await user.click(screen.getByRole('button', { name: /^Rename /, hidden: false }));
    const input = screen.getByLabelText(/^New name for/);
    fake.backend.clearCalls();
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await screen.findByText('Enter a name of 1 to 120 characters.');
    await user.type(input, 'x'.repeat(121));
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByText('Enter a name of 1 to 120 characters.')).toBeTruthy();
    expect(fake.backend.calls).toEqual([]);
  });

  it('reports a world that changed elsewhere, and a failed save, without changing the name', async () => {
    const { user, fake, session } = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await openManager(user);
    await user.click(screen.getByRole('button', { name: /^Rename /, hidden: false }));
    // another device renames it first
    value(await session.repositories.worlds.updateWorldMetadata(W1, { name: 'Elsewhere' }, 1));
    const input = screen.getByLabelText(/^New name for/);
    await user.clear(input);
    await user.type(input, 'Mine');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await screen.findByText(/changed since it was loaded/);
    expect(fake.backend.rows('worlds')[0]?.name).toBe('Elsewhere');

    fake.backend.failNext({
      table: 'worlds',
      operation: 'update',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await screen.findByText(/could not be saved\. Nothing was changed/);
  });

  it('shows the fixed "could not be saved" text, not the raw error, when the repository throws', async () => {
    const { user } = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await openManager(user);
    await user.click(screen.getByRole('button', { name: /^Rename /, hidden: false }));
    const spy = vi
      .spyOn(current().repositories.worlds, 'updateWorldMetadata')
      .mockRejectedValue(new Error('secret-internal-detail'));
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The name could not be saved. Nothing was changed. Try again.');
    expect(document.body.textContent).not.toContain('secret-internal-detail');
    // The form is usable again: the busy state was cleared.
    expect(screen.getByRole('button', { name: 'Save name' }).hasAttribute('disabled')).toBe(false);
    spy.mockRestore();
  });

  it('renames the session sample without touching the cloud', async () => {
    const { user, fake } = await setup();
    await addSample();
    await openManager(user);
    fake.backend.clearCalls();
    await user.click(screen.getByRole('button', { name: /^Rename /, hidden: false }));
    const input = screen.getByLabelText(/^New name for/);
    await user.clear(input);
    await user.type(input, 'My sample');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await screen.findByText('The world is now called “My sample”.');
    expect(fake.backend.calls).toEqual([]);
  });
});

describe('delete', () => {
  async function withEvent() {
    const t = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    const canonicalJson = canonicalize({ n: 1 });
    value(
      await t.session.repositories.provenance.appendEvent({
        ...makeEvent('1'),
        id: '00000000-0000-4000-8000-000000000001',
        worldId: W1,
        canonicalJson,
        eventHash: eventHashOf(canonicalJson),
      }),
    );
    return t;
  }

  it('warns that events are kept, deletes the world, and leaves the event listed with no world', async () => {
    const { user, fake, session } = await withEvent();
    await openManager(user);
    await user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    const group = await screen.findByRole('group', { name: /^Delete / });
    expect(group.textContent).toMatch(/1 provenance event recorded for this world is kept/);
    expect(group.textContent).toMatch(/listed with no world/);
    expect(group.textContent).toContain(ON_CHAIN_NOTICE);
    expect(group.textContent).toContain(ACCOUNT_UNAFFECTED);

    // cancel leaves the world
    await user.click(within(group).getByRole('button', { name: 'Cancel' }));
    expect(fake.backend.rows('worlds')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    await user.click(await screen.findByRole('button', { name: 'Delete world' }));
    await screen.findByText(/was deleted\./);
    expect(fake.backend.rows('worlds')).toHaveLength(0);
    expect(current().world.getState().worlds).toHaveLength(0);
    const events = value(await session.repositories.provenance.listEvents()).events;
    expect(events).toHaveLength(1);
    expect(events[0]?.worldId).toBeNull();
  });

  it('removes kept original files before the world', async () => {
    const t = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    const retained = await current().cloud?.sourceFiles.retain(W1, [
      { role: 'entities', name: 'e.csv', file: new Blob(['a,b\n1,2\n'], { type: 'text/csv' }) },
    ]);
    expect(retained?.[0]?.status).toBe('stored');
    expect(t.fake.storage.objects()).toHaveLength(1);
    await openManager(t.user);
    await t.user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    expect((await screen.findByRole('group', { name: /^Delete / })).textContent).toMatch(
      /original CSV files kept for it/,
    );
    await t.user.click(screen.getByRole('button', { name: 'Delete world' }));
    await screen.findByText(/was deleted\./);
    expect(t.fake.storage.objects()).toHaveLength(0);
    expect(t.fake.backend.rows('source_files')).toHaveLength(0);
  });

  it('deletes the world and reports the orphan when a stored file cannot be removed', async () => {
    const t = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await current().cloud?.sourceFiles.retain(W1, [
      { role: 'entities', name: 'e.csv', file: new Blob(['a,b\n1,2\n'], { type: 'text/csv' }) },
    ]);
    t.fake.storage.failNext({
      operation: 'remove',
      times: 3,
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    await openManager(t.user);
    await t.user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    await t.user.click(await screen.findByRole('button', { name: 'Delete world' }));
    await screen.findByText(/project administrator has to free space/);
    expect(screen.getByText(/Check stored files in Account/)).toBeTruthy();
    expect(t.fake.backend.rows('worlds')).toHaveLength(0);
    expect(t.fake.storage.objects()).toHaveLength(1);
  });

  it('keeps the world listed when the deletion fails', async () => {
    const { user, fake } = await setup({ cloudWorlds: [bigWorld(3, 0, W1)] });
    await waitFor(() => {
      expect(current().world.getState().worlds).toHaveLength(1);
    });
    await openManager(user);
    await user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    await screen.findByRole('group', { name: /^Delete / });
    fake.backend.failNext({
      table: 'worlds',
      operation: 'delete',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    await user.click(screen.getByRole('button', { name: 'Delete world' }));
    await screen.findByText(/The world was not deleted/);
    expect(current().world.getState().worlds).toHaveLength(1);
    expect(fake.backend.rows('worlds')).toHaveLength(1);
  });

  it('deletes the session sample without any cloud call', async () => {
    const { user, fake } = await setup();
    await addSample();
    await openManager(user);
    fake.backend.clearCalls();
    await user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    const group = await screen.findByRole('group', { name: /^Delete / });
    expect(group.textContent).not.toMatch(/original CSV files/);
    await user.click(screen.getByRole('button', { name: 'Delete world' }));
    await screen.findByText(/was deleted\./);
    expect(current().world.getState().worlds).toHaveLength(0);
    expect(
      fake.backend.calls.filter((c) => c.table === 'worlds' && c.operation === 'delete'),
    ).toEqual([]);
  });
});

describe('wording and accessibility', () => {
  it('never calls a limit a quota, and never claims a copy is saved when it is not', async () => {
    const { user } = await setup();
    await addSample();
    await openManager(user);
    expect(document.body.textContent).not.toMatch(/quota|allowance/i);
    expect(document.body.textContent).toContain(LOCATION_LABEL.sample);
  });

  it('has no axe violations with the manager and a confirmation open', async () => {
    const { user } = await setup();
    await addSample();
    await openManager(user);
    await user.click(screen.getByRole('button', { name: /^Delete /, hidden: false }));
    await screen.findByRole('group', { name: /^Delete / });
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
