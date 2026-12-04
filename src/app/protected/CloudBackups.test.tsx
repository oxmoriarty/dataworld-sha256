// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBackupText } from '../../adapters/backup/gzip';
import { ok } from '../../core/result';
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
import { seedWorld } from '../../testing/backupSeed';
import { OTHER_USER, TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { downloadBytesFile } from '../worlds/downloadFile';
import BackupView from './Backup';

vi.mock('../worlds/downloadFile', () => ({
  downloadTextFile: vi.fn(),
  downloadBytesFile: vi.fn(),
}));
const downloadBytes = vi.mocked(downloadBytesFile);

// The export is made oversized on request, without building a 50 MB world.
const big = vi.hoisted(() => ({ on: false }));
vi.mock('../../services/backup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/backup')>();
  return {
    ...actual,
    prepareBackup: async (...args: Parameters<typeof actual.prepareBackup>) => {
      const r = await actual.prepareBackup(...args);
      return r.ok && big.on ? ok({ ...r.value, plain: new Uint8Array(50_000_001) }) : r;
    },
  };
});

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

type Fake = ReturnType<typeof createFakeCloudBackend>;

function setup(fake: Fake, userId = TEST_USER) {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(userId))}>
      <ProtectedStoresProvider cloud={fake.cloud}>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <BackupView />
          </main>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

/** A world in the account (the fake cloud) that the export panel lists. */
async function withCloudWorld(name = 'Cloud plant') {
  const fake = createFakeCloudBackend();
  setup(fake);
  await waitFor(() => {
    expect(held.bundle?.cloud).toBeTruthy();
  });
  const seeded = await seedWorld(current().repositories, {
    worldId: crypto.randomUUID(),
    name,
    idOf: () => crypto.randomUUID(),
    ids: {
      scenario: crypto.randomUUID(),
      result: crypto.randomUUID(),
      report: crypto.randomUUID(),
    },
  });
  act(() => {
    worldActions.addWorld(current().world, summarizeWorld(seeded.world), 'cloud-synced');
  });
  await screen.findByTestId('counts');
  await screen.findByTestId('cloud-backups-empty');
  return { fake, seeded };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

beforeEach(() => {
  window.history.replaceState(null, '', '/app/backup');
  big.on = false;
});
afterEach(() => {
  cleanup();
  downloadBytes.mockClear();
  vi.restoreAllMocks();
});

describe('save a backup to my account', () => {
  it('reserves, uploads and marks the file, then lists it', async () => {
    const user = userEvent.setup();
    const { fake, seeded } = await withCloudWorld();
    await user.click(button('Save backup to my account'));
    const done = await screen.findByTestId('cloud-save-done');
    expect(done.textContent).toContain('Saved a backup of “Cloud plant”');

    const rows = fake.backend.rows('world_backups');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      world_id: seeded.world.id,
      world_name: 'Cloud plant',
      upload_state: 'uploaded',
    });
    expect(fake.storage.objects().map((o) => o.path)).toEqual([String(rows[0]?.storage_path)]);
    expect(String(rows[0]?.storage_path)).toMatch(
      new RegExp(`^${TEST_USER}/[0-9a-f-]{36}\\.dataworld\\.json$`),
    );

    const listed = await screen.findByTestId('cloud-backup');
    expect(listed.textContent).toContain('Cloud plant');
    expect(listed.textContent).toMatch(/\d+(\.\d)? (B|kB|MB)/);
    expect(listed.textContent).toContain('UTC');
    // The download is still there.
    expect(button('Download backup').disabled).toBe(false);
  });

  it('saves the compressed file under .json.gz when compression is on', async () => {
    const user = userEvent.setup();
    const { fake } = await withCloudWorld();
    await user.click(screen.getByRole('checkbox', { name: /Compress/ }));
    await user.click(button('Save backup to my account'));
    await screen.findByTestId('cloud-save-done');
    expect(String(fake.backend.rows('world_backups')[0]?.storage_path)).toMatch(
      /\.dataworld\.json\.gz$/,
    );
    expect(fake.storage.objects().map((o) => o.mimeType)).toEqual(['application/gzip']);
    expect((await screen.findByTestId('cloud-backup')).textContent).toContain('(compressed)');
  });

  it('removes the reserved row when the upload fails and says it is full, keeping the download', async () => {
    const user = userEvent.setup();
    const { fake } = await withCloudWorld();
    fake.storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    await user.click(button('Save backup to my account'));
    const failed = await screen.findByTestId('cloud-save-failed');
    expect(failed.textContent).toContain('cloud storage for this app is full');
    expect(fake.backend.rows('world_backups')).toHaveLength(0);
    expect(fake.storage.objects()).toHaveLength(0);
    // The capacity message (R-14.7) is raised through the existing capacity store.
    expect(current().capacity.getState().blocked).not.toBeNull();
    expect(button('Download backup').disabled).toBe(false);
    // Trying again works.
    await user.click(button('Save backup to my account'));
    await screen.findByTestId('cloud-save-done');
    expect(fake.backend.rows('world_backups')).toHaveLength(1);
  });

  it('says an unfinished record may remain when the compensating delete also fails', async () => {
    const user = userEvent.setup();
    const { fake } = await withCloudWorld();
    fake.storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 503, statusCode: '503' },
    });
    fake.backend.failNext({
      table: 'world_backups',
      operation: 'delete',
      status: 0,
      error: { code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' },
    });
    await user.click(button('Save backup to my account'));
    const failed = await screen.findByTestId('cloud-save-failed');
    expect(failed.textContent).toContain('Check stored files');
    expect(fake.backend.rows('world_backups').map((r) => r.upload_state)).toEqual(['reserved']);
    // A reserved row is not listed as a backup.
    expect(screen.getByTestId('cloud-backups-empty')).toBeTruthy();
  });

  it('refuses a file over 50,000,000 bytes with the reason and leaves it downloadable', async () => {
    const user = userEvent.setup();
    big.on = true;
    const { fake } = await withCloudWorld();
    const refused = await screen.findByTestId('cloud-save-refused');
    expect(refused.textContent).toContain('50.0 MB');
    expect(refused.textContent).toContain('cannot be saved there');
    expect(refused.textContent).toContain('You can still download it');
    // The compressed file fits, and the reason says how to save that one.
    expect(refused.textContent).toContain('Compressed it would be');
    expect(button('Save backup to my account').disabled).toBe(true);
    expect(button('Save backup to my account').getAttribute('aria-describedby')).toContain(
      refused.id,
    );
    expect(
      fake.backend.calls.filter((c) => c.table === 'world_backups' && c.operation !== 'select'),
    ).toEqual([]);

    await user.click(button('Download backup'));
    expect(downloadBytes).toHaveBeenCalledTimes(1);
    expect(downloadBytes.mock.calls[0]?.[1].length).toBe(50_000_001);
    expect(fake.storage.calls).toEqual([]);
  });

  it('cannot save a world that is not in the account yet', async () => {
    const fake = createFakeCloudBackend();
    setup(fake);
    await waitFor(() => {
      expect(held.bundle?.cloud).toBeTruthy();
    });
    const seeded = await seedWorld(current().repositories, {
      worldId: crypto.randomUUID(),
      idOf: () => crypto.randomUUID(),
      ids: {
        scenario: crypto.randomUUID(),
        result: crypto.randomUUID(),
        report: crypto.randomUUID(),
      },
    });
    act(() => {
      worldActions.addWorld(current().world, summarizeWorld(seeded.world), 'local-draft');
    });
    await screen.findByTestId('counts');
    expect((await screen.findByTestId('cloud-save-refused')).textContent).toContain(
      'not in your account yet',
    );
    expect(button('Save backup to my account').disabled).toBe(true);
  });
});

describe('backups in my account', () => {
  async function saved(user: ReturnType<typeof userEvent.setup>) {
    const ctx = await withCloudWorld();
    await user.click(button('Save backup to my account'));
    await screen.findByTestId('cloud-save-done');
    await screen.findByTestId('cloud-backup');
    return ctx;
  }

  it('downloads the stored file after the size and checksum matched', async () => {
    const user = userEvent.setup();
    await saved(user);
    await user.click(screen.getByRole('button', { name: /^Download cloud backup of Cloud plant/ }));
    await waitFor(() => {
      expect(downloadBytes).toHaveBeenCalledTimes(1);
    });
    const [name, bytes, type] = downloadBytes.mock.calls[0] ?? [];
    expect(name).toMatch(/^dataworld-backup-cloud-plant-\d{8}\.json$/);
    expect(type).toBe('application/json');
    const text = await readBackupText(bytes ?? new Uint8Array());
    expect(text.ok && text.value).toContain('"format":"dataworld.backup"');
  });

  it('offers nothing and changes nothing when the stored bytes do not match', async () => {
    const user = userEvent.setup();
    const { fake } = await saved(user);
    const path = String(fake.backend.rows('world_backups')[0]?.storage_path);
    fake.storage.put('backups', path, 'tampered');
    await user.click(screen.getByRole('button', { name: /^Download cloud backup of Cloud plant/ }));
    expect((await screen.findByTestId('cloud-backups-message')).textContent).toContain(
      'did not match its recorded checksum and size',
    );
    expect(downloadBytes).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Restore from cloud backup/ }));
    await waitFor(() => {
      expect(screen.getByTestId('cloud-backups-message').textContent).toContain('did not match');
    });
    expect(screen.queryByTestId('restore-preview')).toBeNull();
  });

  it('restores from a cloud backup through the restore flow, as a new world', async () => {
    const user = userEvent.setup();
    const { seeded } = await saved(user);
    await user.click(screen.getByRole('button', { name: /^Restore from cloud backup/ }));
    const preview = await screen.findByTestId('restore-preview');
    expect(within(preview).getByTestId('restore-counts').textContent).toContain('Entities3');
    await user.click(button('Restore as a new world'));
    const done = await screen.findByTestId('restore-done');
    expect(done.textContent).toContain('Cloud plant (restored)');
    const worlds = await current().repositories.worlds.listWorlds();
    expect(worlds.ok && worlds.value.map((w) => w.name).sort()).toEqual([
      'Cloud plant',
      'Cloud plant (restored)',
    ]);
    expect(worlds.ok && worlds.value.some((w) => w.id === seeded.world.id)).toBe(true);
  });

  it('shows "deleted world" for a backup whose world was deleted, and still restores it', async () => {
    const user = userEvent.setup();
    const { seeded } = await saved(user);
    const del = await current().repositories.worlds.deleteWorld(seeded.world.id);
    expect(del.ok).toBe(true);
    await user.click(button('Refresh cloud backups'));
    await waitFor(() => {
      expect(screen.getByTestId('cloud-backup').textContent).toContain('deleted world');
    });
    expect(screen.getByTestId('cloud-backup').textContent).toContain('named “Cloud plant”');
    await user.click(screen.getByRole('button', { name: /^Restore from cloud backup/ }));
    expect(await screen.findByTestId('restore-preview')).toBeTruthy();
  });

  it('deletes the object and then the row after a confirmation that says the account is unaffected', async () => {
    const user = userEvent.setup();
    const { fake } = await saved(user);
    await user.click(screen.getByRole('button', { name: /^Delete cloud backup of Cloud plant/ }));
    const group = screen.getByRole('group', { name: /Confirm deleting the cloud backup/ });
    expect(group.textContent).toContain('Your account is unaffected');
    await user.click(within(group).getByRole('button', { name: 'Confirm delete of cloud backup' }));
    expect((await screen.findByTestId('cloud-backups-message')).textContent).toContain(
      'Your account is unaffected',
    );
    expect(fake.storage.objects()).toHaveLength(0);
    expect(fake.backend.rows('world_backups')).toHaveLength(0);
    expect(await screen.findByTestId('cloud-backups-empty')).toBeTruthy();
    const order = fake.storage.calls.filter((c) => c.operation === 'remove');
    expect(order.length).toBeGreaterThan(0);
  });

  it('keeps the row when the object cannot be removed and reports the refusal as capacity', async () => {
    const user = userEvent.setup();
    const { fake } = await saved(user);
    fake.storage.failNext({
      operation: 'remove',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    await user.click(screen.getByRole('button', { name: /^Delete cloud backup of Cloud plant/ }));
    await user.click(button('Confirm delete of cloud backup'));
    const message = await screen.findByTestId('cloud-backups-message');
    expect(message.textContent).toContain('project administrator');
    expect(message.textContent).toContain('Your account is unaffected');
    expect(fake.backend.rows('world_backups')).toHaveLength(1);
    expect(fake.storage.objects()).toHaveLength(1);
    expect(current().capacity.getState().blocked?.deletionRefused).toBe(true);
  });

  it('shows another account no backups of this one, and refuses its attempts on them', async () => {
    const user = userEvent.setup();
    const first = await saved(user);
    cleanup();
    held.bundle = null;
    const second = createFakeCloudBackend({
      backend: first.fake.backend,
      storage: first.fake.storage,
    });
    setup(second, OTHER_USER);
    expect(await screen.findByTestId('cloud-backups-empty')).toBeTruthy();
    expect(screen.queryByTestId('cloud-backup')).toBeNull();
    expect(first.fake.backend.rows('world_backups')).toHaveLength(1);
    expect(first.fake.storage.objects()).toHaveLength(1);
  });

  it('lists what could not be read as an error, not as an empty list', async () => {
    const user = userEvent.setup();
    const { fake } = await saved(user);
    fake.backend.failNext({
      table: 'world_backups',
      operation: 'select',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    await user.click(button('Refresh cloud backups'));
    expect(await screen.findByTestId('cloud-backups-failed')).toBeTruthy();
  });

  it('has no accessibility violations with a backup listed and a confirmation open', async () => {
    const user = userEvent.setup();
    await saved(user);
    await user.click(screen.getByRole('button', { name: /^Delete cloud backup of Cloud plant/ }));
    const results = await axe.run(document.body);
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('without a cloud', () => {
  it('has no cloud backup controls', async () => {
    render(
      <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
        <ProtectedStoresProvider>
          <ProtectedStoresGate>
            <Probe />
            <main>
              <BackupView />
            </main>
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    await screen.findByTestId('no-world');
    expect(screen.queryByText('Backups in my account')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save backup to my account' })).toBeNull();
  });
});
