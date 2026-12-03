// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isGzip, readBackupText } from '../../adapters/backup/gzip';
import { sha256Bytes } from '../../adapters/backup/sha256';
import { parseBackup, type BackupFile } from '../../core/backup';
import { parseVerificationBundle } from '../../core/verifier';
import { err, ok, unavailable } from '../../core/result';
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
  type WorldLocation,
} from '../../state';
import { seedWorld } from '../../testing/backupSeed';
import { TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { makeEvent, makeTransaction } from '../../testing/repository-contract';
import { downloadBytesFile, downloadTextFile } from '../worlds/downloadFile';
import BackupView from './Backup';

vi.mock('../worlds/downloadFile', () => ({
  downloadTextFile: vi.fn(),
  downloadBytesFile: vi.fn(),
}));
const downloadBytes = vi.mocked(downloadBytesFile);
const downloadText = vi.mocked(downloadTextFile);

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

function Toggle() {
  const [shown, setShown] = useState(true);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setShown((v) => !v);
        }}
      >
        toggle page
      </button>
      {shown ? <BackupView /> : null}
    </>
  );
}

function setup(cloud?: ReturnType<typeof createFakeCloudBackend>['cloud'], userId = 'u1') {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(userId))}>
      <ProtectedStoresProvider {...(cloud ? { cloud } : {})}>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <Toggle />
          </main>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

function list(world: Awaited<ReturnType<typeof seedWorld>>['world'], location: WorldLocation) {
  act(() => {
    worldActions.addWorld(current().world, summarizeWorld(world), location);
  });
}

/** The backup written by the last download, read back through the importer's own parser. */
async function downloaded(): Promise<{ file: BackupFile; name: string; zipped: boolean }> {
  const call = downloadBytes.mock.calls.at(-1);
  if (!call) throw new Error('nothing was downloaded');
  const [name, bytes] = call;
  const text = await readBackupText(bytes);
  if (!text.ok) throw new Error('unreadable download');
  const parsed = await parseBackup(text.value, sha256Bytes);
  if (!parsed.ok) throw new Error(`invalid backup: ${JSON.stringify(parsed.error.issues)}`);
  return { file: parsed.value, name, zipped: isGzip(bytes) };
}

beforeEach(() => {
  window.history.replaceState(null, '', '/app/backup');
});
afterEach(() => {
  cleanup();
  downloadBytes.mockClear();
  downloadText.mockClear();
  vi.restoreAllMocks();
});

describe('Export a world', () => {
  it('says there is nothing to export without a world', async () => {
    setup();
    expect(await screen.findByTestId('no-world')).toBeTruthy();
  });

  it('shows counts, size and the salt warning, then downloads a valid backup of everything', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const seeded = await seedWorld(current().repositories, {
      layout: { a: [10.4, 20.6] },
    });
    list(seeded.world, 'local-draft');
    const counts = await screen.findByTestId('counts');
    expect(counts.textContent).toContain('Entities3');
    expect(counts.textContent).toContain('Scenarios1');
    expect(counts.textContent).toContain('Saved results1');
    expect(counts.textContent).toContain('Reports1');
    expect(counts.textContent).toContain('Provenance records2');
    expect(counts.textContent).toContain('Transactions2');
    expect(counts.textContent).toContain('Verification checks1');
    expect(counts.textContent).toContain('Saved layout positions1');

    // The size is shown before the download, and the private data warning stands next to it.
    expect(screen.getByTestId('file-size').textContent).toMatch(/File size: \d+(\.\d)? (B|kB|MB)/);
    const warning = screen.getByTestId('backup-salt-warning');
    expect(warning.textContent).toContain('private salts');
    expect(warning.textContent).toContain('full payloads');

    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    expect(downloadBytes).toHaveBeenCalledTimes(1);
    const { file, name, zipped } = await downloaded();
    expect(zipped).toBe(false);
    expect(name).toMatch(/^dataworld-backup-backup-world-\d{8}\.json$/);
    expect(file.exportedAt).toBeGreaterThan(1_600_000_000_000);
    expect(file.world.name).toBe(seeded.world.name);
    expect(file.entities).toHaveLength(3);
    expect(file.scenarios).toHaveLength(1);
    expect(file.scenarioResults).toHaveLength(1);
    expect(file.reports).toHaveLength(1);
    expect(file.layout.positions).toEqual({ a: [10, 21] });
    // Provenance keeps salt, hash, canonical JSON and every transaction and check field.
    const first = file.provenance.find((e) => e.id.endsWith('event-1'));
    expect(first?.salt).toBe(`0x${'11'.repeat(32)}`);
    expect(first?.transactions[0]).toMatchObject({
      txHash: `0x${'1'.repeat(64)}`,
      chainId: 84532,
      receipt: 'success',
      blockNumber: '100',
    });
    expect(first?.verifications[0]).toMatchObject({ result: 'match', blockNumber: '123' });
  });

  it('marks records with a transaction still waiting for a receipt', async () => {
    setup();
    await screen.findByTestId('no-world');
    const seeded = await seedWorld(current().repositories);
    list(seeded.world, 'local-draft');
    const pending = await screen.findByTestId('pending');
    expect(pending.textContent).toContain(
      '1 provenance record has a transaction that is still waiting for a receipt',
    );
    expect(pending.textContent).toContain(seeded.events[1]?.eventHash ?? 'missing');
    expect(screen.getByTestId('world-pending').textContent).toContain('local draft');
  });

  it('downloads a gzip file when asked, with the size of that file shown', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const seeded = await seedWorld(current().repositories);
    list(seeded.world, 'cloud-synced');
    await screen.findByTestId('counts');
    const plainText = screen.getByTestId('file-size').textContent;
    await user.click(screen.getByRole('checkbox', { name: /Compress/ }));
    expect(screen.getByTestId('file-size').textContent).not.toBe(plainText);
    expect(screen.getByTestId('file-size').textContent).toContain('before compression');
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    const { file, name, zipped } = await downloaded();
    expect(zipped).toBe(true);
    expect(name).toMatch(/\.json\.gz$/);
    expect(file.entities).toHaveLength(3);
  });

  it('lists records the repository skipped, leaves them out and explains why', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const events = vi.spyOn(repos.provenance, 'listEvents');
    events.mockResolvedValue(
      ok({
        events: seeded.events.slice(0, 1),
        failed: [
          { id: 'bad-event', reason: 'hash_mismatch' },
          { id: null, reason: 'invalid_record' },
        ],
      }),
    );
    const results = vi.spyOn(repos.results, 'listResults');
    results.mockResolvedValue(
      ok({ results: [], failed: [{ id: seeded.resultId, reason: 'invalid_record' }] }),
    );
    list(seeded.world, 'cloud-synced');
    const leftOut = await screen.findByTestId('left-out');
    // The result failed, so its report is left out with it.
    expect(leftOut.textContent).toContain('4 records were left out');
    expect(leftOut.textContent).toContain(
      'Provenance record bad-event: failed its integrity check',
    );
    expect(leftOut.textContent).toContain('Provenance record (no readable id): could not be read');
    expect(leftOut.textContent).toContain(`Scenario result ${seeded.resultId}: could not be read`);
    expect(leftOut.textContent).toContain(
      `Report ${seeded.reportId}: belongs to a scenario result that was left out`,
    );
    await screen.findByTestId('counts');
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    const { file } = await downloaded();
    expect(file.provenance.map((e) => e.id)).toEqual([seeded.events[0]?.id]);
    expect(file.scenarioResults).toEqual([]);
    expect(file.reports).toEqual([]);
    expect(JSON.stringify(file)).not.toContain('bad-event');
  });

  it('names a layout position that is out of range and exports without it on request', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    vi.spyOn(repos.layouts, 'getLayout').mockResolvedValue(
      ok({
        worldId: seeded.world.id,
        positions: { a: [1, 2], b: [1e300, 0] },
        revision: 1,
      }),
    );
    list(seeded.world, 'cloud-synced');
    const alert = await screen.findByTestId('out-of-range');
    expect(alert.textContent).toContain('outside the range a backup can hold');
    expect(within(alert).getByText('b')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download backup' })).toBeNull();
    await user.click(within(alert).getByRole('button', { name: 'Export without those positions' }));
    expect((await screen.findByTestId('dropped-positions')).textContent).toContain(
      '1 saved node position is not in this backup',
    );
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    expect((await downloaded()).file.layout.positions).toEqual({ a: [1, 2] });
  });

  it('exports nothing when a read fails, instead of leaving data out silently', async () => {
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    vi.spyOn(repos.reports, 'listReports').mockResolvedValue(err(unavailable()));
    list(seeded.world, 'cloud-synced');
    expect((await screen.findByTestId('read-failed')).textContent).toContain('no backup was made');
    expect(screen.queryByRole('button', { name: 'Download backup' })).toBeNull();
  });

  it('still downloads after the connection is lost, from the data read in this session', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    list(seeded.world, 'cloud-synced');
    await screen.findByTestId('counts');
    // Offline from here on: every read fails.
    for (const method of ['getWorld'] as const) {
      vi.spyOn(repos.worlds, method).mockResolvedValue(err(unavailable()));
    }
    await user.click(screen.getByRole('button', { name: 'Read the world again' }));
    const note = await screen.findByTestId('from-memory');
    expect(note.textContent).toContain('could not be reached');
    await screen.findByTestId('counts');
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    expect((await downloaded()).file.entities).toHaveLength(3);
  });

  it('opens offline after a visit while online, from the data read earlier in the session', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    list(seeded.world, 'cloud-synced');
    await screen.findByTestId('counts');
    await user.click(screen.getByRole('button', { name: 'toggle page' }));
    vi.spyOn(repos.worlds, 'getWorld').mockResolvedValue(err(unavailable()));
    await user.click(screen.getByRole('button', { name: 'toggle page' }));
    expect((await screen.findByTestId('from-memory')).textContent).toContain(
      'could not be reached',
    );
    await screen.findByTestId('counts');
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    expect((await downloaded()).file.provenance).toHaveLength(2);
  });

  it('cannot export an unread world when offline and nothing was read before', async () => {
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    vi.spyOn(repos.worlds, 'getWorld').mockResolvedValue(err(unavailable()));
    list(seeded.world, 'cloud-synced');
    expect(await screen.findByTestId('read-failed')).toBeTruthy();
  });

  it('exports a world held only in this session and says it is the only copy', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const seeded = await seedWorld(current().repositories);
    list(seeded.world, 'session');
    expect((await screen.findByTestId('session-only')).textContent).toContain('only copy');
    await screen.findByTestId('counts');
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    expect((await downloaded()).file.world.name).toBe(seeded.world.name);
  });

  it('reads a cloud world through the cloud repositories', async () => {
    const user = userEvent.setup();
    const { cloud } = createFakeCloudBackend();
    setup(cloud, TEST_USER);
    await waitFor(() => {
      expect(held.bundle?.cloud).toBeTruthy();
    });
    const worldId = crypto.randomUUID();
    const seeded = await seedWorld(current().repositories, {
      worldId,
      idOf: () => crypto.randomUUID(),
      ids: {
        scenario: crypto.randomUUID(),
        result: crypto.randomUUID(),
        report: crypto.randomUUID(),
      },
    });
    list(seeded.world, 'cloud-synced');
    await screen.findByTestId('counts');
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    const { file } = await downloaded();
    expect(file.scenarioResults).toHaveLength(1);
    expect(file.provenance).toHaveLength(2);
  });

  it('has no accessibility violations', async () => {
    setup();
    await screen.findByTestId('no-world');
    const seeded = await seedWorld(current().repositories);
    list(seeded.world, 'local-draft');
    await screen.findByTestId('counts');
    const results = await axe.run(document.body);
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Export all my provenance records', () => {
  it('downloads one verification bundle per record with a transaction, including orphans', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    await seedWorld(repos);
    const orphan = await repos.provenance.appendEvent(
      makeEvent('3', { worldId: null, id: 'orphan' }),
    );
    if (!orphan.ok) throw new Error('append');
    await repos.provenance.addTransaction(
      orphan.value.id,
      makeTransaction('3', { receipt: 'success', blockNumber: '5' }),
    );
    await repos.provenance.appendEvent(makeEvent('4', { worldId: null, id: 'no-tx' }));
    await user.click(screen.getByRole('button', { name: 'Export all my provenance records' }));
    const count = await screen.findByTestId('all-count');
    expect(count.textContent).toContain('3 of 4 records can be exported as bundles');
    expect(count.textContent).toContain('1 have no transaction yet');
    expect(screen.getByTestId('all-warning').textContent).toContain('private salt');
    await user.click(screen.getByRole('button', { name: 'Download 3 bundles' }));
    expect(downloadText).toHaveBeenCalledTimes(3);
    for (const [, text] of downloadText.mock.calls) {
      expect(parseVerificationBundle(text).ok).toBe(true);
    }
  });

  it('lists unreadable records and never exports them', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    const repos = current().repositories;
    vi.spyOn(repos.provenance, 'listEvents').mockResolvedValue(
      ok({ events: [], failed: [{ id: 'bad', reason: 'hash_mismatch' }] }),
    );
    await user.click(screen.getByRole('button', { name: 'Export all my provenance records' }));
    const left = await screen.findByTestId('all-left-out');
    expect(left.textContent).toContain('Provenance record bad: failed its integrity check');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /Download 0 bundles/ }).disabled,
    ).toBe(true);
  });

  it('reports a failed read and exports nothing', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    vi.spyOn(current().repositories.provenance, 'listEvents').mockResolvedValue(err(unavailable()));
    await user.click(screen.getByRole('button', { name: 'Export all my provenance records' }));
    expect((await screen.findByTestId('all-error')).textContent).toContain('nothing was exported');
    expect(downloadText).not.toHaveBeenCalled();
  });
});
