// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipBytes } from '../../adapters/backup/gzip';
import { computeChecksum } from '../../core/backup';
import { err, unavailable } from '../../core/result';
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
import { AuthGate } from '../AuthGate';
import type { RouteDef } from '../router/match';
import { routes as realRoutes } from '../routes';
import { collectWorld, prepareBackup, type PreparedBackup } from '../../services/backup';
import type { RepositorySet } from '../../services/repositories';
import { seedWorld, type Seeded } from '../../testing/backupSeed';
import { TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { sha256 } from '../../testing/backupFixtures';
import BackupView from './Backup';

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

function setup(cloud?: ReturnType<typeof createFakeCloudBackend>['cloud'], userId = 'u1') {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(userId))}>
      <ProtectedStoresProvider {...(cloud ? { cloud } : {})}>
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

/** The backup of a seeded world, built the way the export does. */
async function backupOf(repos: RepositorySet, seeded: Seeded): Promise<PreparedBackup> {
  const collected = await collectWorld(repos, seeded.world.id, {
    sessionOnly: false,
    now: Date.now,
  });
  if (!collected.ok) throw new Error('collect');
  const prepared = await prepareBackup(collected.value, {
    sha256,
    gzip: gzipBytes,
    appVersion: '0.0.0+test',
    now: () => 1_800_000_000_000,
  });
  if (!prepared.ok) throw new Error('prepare');
  return prepared.value;
}

const toFile = (bytes: Uint8Array, name = 'backup.json') =>
  new File([bytes.slice()], name, { type: 'application/json' });

/** A file with edits applied and the checksum recomputed, so only the edit under test is wrong. */
async function editedFile(
  backup: PreparedBackup,
  change: (f: Record<string, unknown>) => void,
): Promise<File> {
  const file = JSON.parse(backup.text) as Record<string, unknown>;
  change(file);
  const body = { ...file };
  delete body.checksum;
  file.checksum = await computeChecksum(body as never, sha256);
  return toFile(new TextEncoder().encode(JSON.stringify(file)));
}

async function snapshot(repos: RepositorySet, id: string) {
  const world = await repos.worlds.getWorld(id);
  const scenarios = await repos.scenarios.listScenarios(id);
  const events = await repos.provenance.listEvents({ worldId: id });
  return JSON.stringify({ world, scenarios, events });
}

async function allWorlds(repos: RepositorySet) {
  const r = await repos.worlds.listWorlds();
  if (!r.ok) throw new Error('list');
  return r.value;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/app/backup');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NOTICE =
  'Restoring a backup does not restore anything on-chain. Verify each record against Base Sepolia.';

async function choose(user: ReturnType<typeof userEvent.setup>, file: File) {
  await user.upload(screen.getByLabelText('Backup file'), file);
}

describe('Restore from a backup', () => {
  it('shows the on-chain notice before anything is chosen', async () => {
    setup();
    expect((await screen.findByTestId('restore-notice')).textContent).toBe(NOTICE);
  });

  it('previews counts, restores a new world with new ids and restored facts, and leaves the original alone', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    const before = await snapshot(repos, seeded.world.id);

    await choose(user, toFile(backup.plain));
    const preview = await screen.findByTestId('restore-preview');
    expect(within(preview).getByTestId('restore-counts').textContent).toContain('Entities3');
    expect(within(preview).getByTestId('restore-counts').textContent).toContain(
      'Provenance records2',
    );
    // The same account still holds these records, so they are listed as not copied again.
    expect(screen.getByTestId('duplicate-events').textContent).toContain(
      '2 provenance records already exist in your account',
    );
    await user.click(screen.getByRole('button', { name: 'Restore as a new world' }));
    const done = await screen.findByTestId('restore-done');
    expect(done.textContent).toContain('Restored as a new world');
    expect(screen.getByTestId('restore-done-notice').textContent).toBe(NOTICE);

    const worlds = await allWorlds(repos);
    expect(worlds).toHaveLength(2);
    const restored = worlds.find((w) => w.id !== seeded.world.id);
    if (!restored) throw new Error('no restored world');
    expect(restored.name).toBe('Backup world (restored)');
    // The original is untouched.
    expect(await snapshot(repos, seeded.world.id)).toBe(before);
    // New ids everywhere, links rewritten.
    const scenarios = await repos.scenarios.listScenarios(restored.id);
    if (!scenarios.ok) throw new Error('scenarios');
    expect(scenarios.value).toHaveLength(1);
    expect(scenarios.value[0]?.id).not.toBe(seeded.scenarioId);
    const results = await repos.results.listResults(scenarios.value[0]?.id ?? '');
    if (!results.ok) throw new Error('results');
    expect(results.value.results[0]?.id).not.toBe(seeded.resultId);
    const reports = await repos.reports.listReports(restored.id);
    if (!reports.ok) throw new Error('reports');
    expect(reports.value.reports[0]?.scenarioResultId).toBe(results.value.results[0]?.id);
    // The world is listed and selected.
    expect(current().world.getState().activeWorldId).toBe(restored.id);
  });

  it('copies provenance into a new account state: same hash and salt, restored transactions pending, checks as history', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    // Another account state: take the original records away, so nothing is a duplicate.
    for (const e of seeded.events) await repos.provenance.deleteEvent(e.id);
    await repos.worlds.deleteWorld(seeded.world.id);

    await choose(user, toFile(backup.plain));
    await screen.findByTestId('restore-preview');
    expect(screen.queryByTestId('duplicate-events')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Restore as a new world' }));
    await screen.findByTestId('restore-done');

    const worlds = await allWorlds(repos);
    expect(worlds).toHaveLength(1);
    const listed = await repos.provenance.listEvents({ worldId: worlds[0]?.id ?? '' });
    if (!listed.ok) throw new Error('events');
    expect(listed.value.events).toHaveLength(2);
    for (const original of seeded.events) {
      const copy = listed.value.events.find((e) => e.eventHash === original.eventHash);
      expect(copy).toBeTruthy();
      expect(copy?.id).not.toBe(original.id);
      expect(copy?.salt).toBe(original.salt);
      expect(copy?.canonicalJson).toBe(original.canonicalJson);
      // Every transaction is restored and pending, even one that was successful before.
      for (const tx of copy?.transactions ?? []) {
        expect(tx.restored).toBe(true);
        expect(tx.receipt).toBe('pending');
      }
      for (const check of copy?.verifications ?? []) expect(check.restored).toBe(true);
    }
    const withCheck = listed.value.events.find((e) => e.verifications.length > 0);
    expect(withCheck?.verifications[0]?.result).toBe('match');
    expect(withCheck?.verifications[0]?.restored).toBe(true);
  });

  it('never overwrites: restoring the same file twice makes two new worlds and leaves the first alone', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    const originalBefore = await snapshot(repos, seeded.world.id);
    for (let i = 0; i < 2; i++) {
      await choose(user, toFile(backup.plain));
      await screen.findByTestId('restore-preview');
      await user.click(screen.getByRole('button', { name: 'Restore as a new world' }));
      await waitFor(() => {
        expect(screen.getByTestId('restore-done')).toBeTruthy();
      });
    }
    const worlds = await allWorlds(repos);
    expect(worlds).toHaveLength(3);
    expect(new Set(worlds.map((w) => w.id)).size).toBe(3);
    expect(await snapshot(repos, seeded.world.id)).toBe(originalBefore);
    // Provenance records cannot be stored twice in one account (same hash), so they stay with the original.
    const all = await repos.provenance.listEvents();
    expect(all.ok && all.value.events).toHaveLength(2);
    expect(screen.getByTestId('restore-skipped').textContent).toContain(
      'already in your account, not copied again',
    );
  });

  it('warns when the recorded dataset hash does not match, and says the records describe the old data', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    const file = await editedFile(backup, (f) => {
      const entities = f.entities as { name: string }[];
      if (entities[0]) entities[0].name = 'Edited after export';
    });
    await choose(user, file);
    const warning = await screen.findByTestId('dataset-hash-warning');
    expect(warning.textContent).toContain('do not match the dataset hash recorded in it');
    expect(within(warning).getByTestId('dataset-mismatch-events').textContent).toContain(
      '2 provenance records name a different dataset hash',
    );
    expect(within(warning).getByTestId('dataset-mismatch-events').textContent).toContain(
      'do not vouch for the restored data',
    );
    expect(within(warning).getByTestId('dataset-mismatch-events').textContent).not.toMatch(
      /marked/,
    );
    // A warning, not a block: the restore is still possible.
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Restore as a new world' }).disabled,
    ).toBe(false);
  });

  it('shows no dataset warning for an untouched file', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    await choose(user, toFile((await backupOf(repos, seeded)).plain));
    await screen.findByTestId('restore-preview');
    expect(screen.queryByTestId('dataset-hash-warning')).toBeNull();
    expect(screen.queryByTestId('bad-events')).toBeNull();
  });

  it('recomputes every event hash: a record whose hash is wrong is shown as an issue and never restored', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    for (const e of seeded.events) await repos.provenance.deleteEvent(e.id);
    const file = await editedFile(backup, (f) => {
      const events = f.provenance as { canonicalJson: string }[];
      if (events[0]) events[0].canonicalJson = '{"n":"tampered"}';
    });
    await choose(user, file);
    expect((await screen.findByTestId('bad-events')).textContent).toContain(
      '1 provenance record failed its integrity check',
    );
    await user.click(screen.getByRole('button', { name: 'Restore as a new world' }));
    const done = await screen.findByTestId('restore-done');
    expect(within(done).getByTestId('restore-skipped').textContent).toContain(
      'failed its integrity check, not restored',
    );
    const world = (await allWorlds(repos)).find((w) => w.id !== seeded.world.id);
    const listed = await repos.provenance.listEvents({ worldId: world?.id ?? '' });
    expect(listed.ok && listed.value.events).toHaveLength(1);
    expect(listed.ok && JSON.stringify(listed.value.events)).not.toContain('tampered');
  });

  it('reads a gzip file', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    await choose(user, toFile(backup.gzipped, 'backup.json.gz'));
    expect((await screen.findByTestId('restore-counts')).textContent).toContain('Entities3');
  });

  it('refuses a damaged file, writes nothing and says why', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    const damaged = backup.text.replace('"Backup world"', '"Backup w0rld"');
    await choose(user, toFile(new TextEncoder().encode(damaged)));
    const invalid = await screen.findByTestId('restore-invalid');
    expect(invalid.textContent).toContain('Nothing was saved');
    expect(invalid.textContent).toContain('checksum: mismatch');
    expect(screen.queryByRole('button', { name: 'Restore as a new world' })).toBeNull();
    expect(await allWorlds(repos)).toHaveLength(1);
  });

  it('refuses a file that is not a backup, and a hostile one', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    await choose(user, toFile(new TextEncoder().encode('{"__proto__":{"x":1}}')));
    expect((await screen.findByTestId('restore-invalid')).textContent).toContain('forbidden_key');
    await choose(user, toFile(new TextEncoder().encode('not json at all')));
    await waitFor(() => {
      expect(screen.getByTestId('restore-invalid').textContent).toContain('invalid_json');
    });
    expect(await allWorlds(current().repositories)).toHaveLength(0);
  });

  it('removes what it saved when a write fails, and never touches older data', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    const backup = await backupOf(repos, seeded);
    for (const e of seeded.events) await repos.provenance.deleteEvent(e.id);
    const real = repos.provenance.addTransaction.bind(repos.provenance);
    let calls = 0;
    vi.spyOn(repos.provenance, 'addTransaction').mockImplementation(async (id, tx) => {
      calls += 1;
      return calls === 2 ? err(unavailable()) : real(id, tx);
    });
    const originalBefore = await snapshot(repos, seeded.world.id);
    await choose(user, toFile(backup.plain));
    await screen.findByTestId('restore-preview');
    await user.click(screen.getByRole('button', { name: 'Restore as a new world' }));
    const failed = await screen.findByTestId('restore-failed');
    expect(failed.textContent).toContain('while saving the provenance records');
    expect(failed.textContent).toContain('was removed again');
    expect(await allWorlds(repos)).toHaveLength(1);
    const all = await repos.provenance.listEvents();
    expect(all.ok && all.value.events).toHaveLength(0);
    expect(await snapshot(repos, seeded.world.id)).toBe(originalBefore);
  });

  it('restores into the cloud through the cloud repositories', async () => {
    const user = userEvent.setup();
    const { cloud } = createFakeCloudBackend();
    setup(cloud, TEST_USER);
    await waitFor(() => {
      expect(held.bundle?.cloud).toBeTruthy();
    });
    const repos = current().repositories;
    const seeded = await seedWorld(repos, {
      worldId: crypto.randomUUID(),
      idOf: () => crypto.randomUUID(),
      ids: {
        scenario: crypto.randomUUID(),
        result: crypto.randomUUID(),
        report: crypto.randomUUID(),
      },
    });
    const backup = await backupOf(repos, seeded);
    await choose(user, toFile(backup.plain));
    await screen.findByTestId('restore-preview');
    await user.click(screen.getByRole('button', { name: 'Restore as a new world' }));
    await screen.findByTestId('restore-done');
    const worlds = await allWorlds(repos);
    expect(worlds).toHaveLength(2);
    const item = current()
      .world.getState()
      .worlds.find((w) => w.summary.id === current().world.getState().activeWorldId);
    expect(item?.location).toBe('cloud-synced');
  });

  it('has no accessibility violations with a preview open', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('restore-notice');
    const repos = current().repositories;
    const seeded = await seedWorld(repos);
    await choose(user, toFile((await backupOf(repos, seeded)).plain));
    await screen.findByTestId('restore-preview');
    act(() => {
      worldActions.addWorld(current().world, summarizeWorld(seeded.world), 'cloud-synced');
    });
    const results = await axe.run(document.body);
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('restore needs a session', () => {
  function gate(initial: ReturnType<typeof sessionActions.unauthenticated>) {
    const load = vi.fn(() => import('./Backup'));
    const table: RouteDef[] = realRoutes.map((route) =>
      'path' in route && route.path === '/app/backup' && 'load' in route
        ? { ...route, load }
        : route,
    );
    window.history.replaceState(null, '', '/app/backup');
    render(
      <SessionStoreProvider store={createSessionStore(initial)}>
        <ProtectedStoresProvider>
          <AuthGate routes={table} />
        </ProtectedStoresProvider>
      </SessionStoreProvider>,
    );
    return { load };
  }

  it('an unauthenticated visit goes to login and never loads the backup page or a file input', async () => {
    const { load } = gate(sessionActions.unauthenticated());
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(screen.queryByLabelText('Backup file')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('an expired session cannot restore either', async () => {
    const { load } = gate(sessionActions.expired('u1'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(screen.queryByLabelText('Backup file')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('a signed-in user gets the restore panel', async () => {
    gate(sessionActions.authenticated('u1'));
    expect(await screen.findByLabelText('Backup file')).toBeTruthy();
  });
});
