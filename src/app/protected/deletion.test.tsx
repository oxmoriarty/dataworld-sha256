// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { canonicalize } from '../../core/events';
import {
  ACCOUNT_UNAFFECTED,
  DELETE_ALL_PHRASE,
  ON_CHAIN_NOTICE,
} from '../../services/storage/deletionWording';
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
import { W1, value } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import {
  eventHashOf,
  makeEvent,
  makeScenario,
  makeStoredReport,
  makeStoredResult,
  makeWorld,
} from '../../testing/repository-contract';
import { SavedScenariosList } from './scenario/SavedScenarios';
import { DataAndStoragePanel } from './DataAndStorage';
import ProvenanceView from './Provenance';
import ReportsView from './Reports';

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

/** Runs `seed` once with the user's stores, then shows `children`. */
function Seeded<T>({
  seed,
  children,
}: {
  seed: (stores: ProtectedStores) => Promise<T>;
  children: (seeded: T) => ReactNode;
}) {
  const stores = useProtectedStores();
  const [ready, setReady] = useState<{ value: T } | null>(null);
  useEffect(() => {
    let live = true;
    void seed(stores).then((v) => {
      if (live) setReady({ value: v });
    });
    return () => {
      live = false;
    };
    // seeded once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ready ? <>{children(ready.value)}</> : null;
}

function mount(ui: ReactNode, fake?: ReturnType<typeof createFakeCloudBackend>, userId = 'u1') {
  window.history.replaceState(null, '', '/app/provenance');
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(userId))}>
      <ProtectedStoresProvider {...(fake ? { cloud: fake.cloud } : {})}>
        <ProtectedStoresGate>
          <Probe />
          <main>{ui}</main>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

function firstOf<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error('expected at least one item');
  return item;
}
function cloudOf(stores: ProtectedStores): NonNullable<ProtectedStores['cloud']> {
  if (!stores.cloud) throw new Error('expected a cloud backend');
  return stores.cloud;
}

const noAccountDeletion = () => {
  expect(
    screen.queryByRole('button', { name: /(delete|remove|close) (my |your )?account/i }),
  ).toBeNull();
};

async function addWorld(
  stores: ProtectedStores,
  id: string,
  location: 'cloud-synced' | 'local-draft' = 'local-draft',
) {
  const created = value(await stores.repositories.worlds.createWorld(makeWorld({ id })));
  worldActions.addWorld(stores.world, summarizeWorld(created), location);
  worldActions.setActiveWorld(stores.world, created.id);
  return created;
}

function sealed(n: number, worldId: string | null) {
  const canonicalJson = canonicalize({ n });
  return {
    ...makeEvent('1'),
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    worldId,
    canonicalJson,
    eventHash: eventHashOf(canonicalJson),
  };
}

describe('delete a saved scenario', () => {
  it('asks first, says the account is unaffected, then deletes the scenario with its results and reports', async () => {
    const user = userEvent.setup();
    mount(
      <Seeded
        seed={async (stores) => {
          const world = await addWorld(stores, 'world-1');
          const repos = stores.repositories;
          value(await repos.scenarios.createScenario(makeScenario()));
          value(await repos.results.saveResult(makeStoredResult()));
          value(await repos.reports.saveReport(makeStoredReport()));
          return world;
        }}
      >
        {(world) => <SavedScenariosList world={world} reloadKey={0} onOpen={() => undefined} />}
      </Seeded>,
    );
    await screen.findByText(/Alpha offline/);
    await user.click(screen.getByRole('button', { name: 'Delete scenario Alpha offline' }));
    const group = screen.getByRole('group', { name: 'Confirm deleting scenario Alpha offline' });
    expect(group.textContent).toContain(ACCOUNT_UNAFFECTED);
    // nothing is deleted before the confirmation
    expect(value(await current().repositories.scenarios.listScenarios('world-1'))).toHaveLength(1);
    await user.click(within(group).getByRole('button', { name: 'Cancel' }));
    expect(value(await current().repositories.scenarios.listScenarios('world-1'))).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Delete scenario Alpha offline' }));
    await user.click(
      screen.getByRole('button', { name: 'Confirm delete of scenario Alpha offline' }),
    );
    await screen.findByText(/was deleted with its stored results and reports/);
    expect(screen.getByTestId('saved-scenarios-status').textContent).toContain(ACCOUNT_UNAFFECTED);
    const repos = current().repositories;
    expect(value(await repos.scenarios.listScenarios('world-1'))).toEqual([]);
    expect(value(await repos.reports.listReports('world-1')).reports).toEqual([]);
    noAccountDeletion();
  });
});

describe('delete a saved report', () => {
  it('deletes only the report and keeps the scenario and its result', async () => {
    const user = userEvent.setup();
    mount(
      <Seeded
        seed={async (stores) => {
          await addWorld(stores, 'world-1');
          const repos = stores.repositories;
          value(await repos.scenarios.createScenario(makeScenario()));
          value(await repos.results.saveResult(makeStoredResult()));
          value(await repos.reports.saveReport(makeStoredReport()));
          value(
            await repos.reports.saveReport(makeStoredReport({ id: 'report-2', createdAt: 9000 })),
          );
        }}
      >
        {() => <ReportsView />}
      </Seeded>,
    );
    const first = await screen.findAllByRole('button', { name: /^Delete report saved / });
    expect(first).toHaveLength(2);
    await user.click(firstOf(first));
    const group = screen.getByRole('group', { name: /^Confirm deleting report saved / });
    expect(group.textContent).toContain(ACCOUNT_UNAFFECTED);
    await user.click(within(group).getByRole('button', { name: /^Confirm delete of report/ }));
    await screen.findByTestId('report-deleted');
    expect(screen.getByTestId('report-deleted').textContent).toContain(ACCOUNT_UNAFFECTED);
    const repos = current().repositories;
    expect(value(await repos.reports.listReports('world-1')).reports.map((r) => r.id)).toEqual([
      'report-2',
    ]);
    expect(value(await repos.results.getResult('result-1')).id).toBe('result-1');
    expect(screen.getAllByRole('button', { name: /^Delete report saved / })).toHaveLength(1);
    noAccountDeletion();
  });
});

describe('delete a provenance record', () => {
  async function seeded() {
    const fake = createFakeCloudBackend();
    mount(
      <Seeded
        seed={async (stores) => {
          await addWorld(stores, W1, 'cloud-synced');
          value(await stores.repositories.provenance.appendEvent(sealed(1, W1)));
          value(await stores.repositories.provenance.appendEvent(sealed(2, null)));
        }}
      >
        {() => <ProvenanceView />}
      </Seeded>,
      fake,
      TEST_USER,
    );
    await screen.findAllByTestId('event-card');
    return fake;
  }

  it('shows the on-chain notice and the account notice where deletion is offered, before and in the confirmation', async () => {
    const user = userEvent.setup();
    await seeded();
    const card = firstOf(screen.getAllByTestId('event-card'));
    const offered = within(card).getByTestId('delete-event');
    expect(offered.textContent).toMatch(/does not remove an anchor from the chain/);
    expect(offered.textContent).toContain(ACCOUNT_UNAFFECTED);
    await user.click(within(card).getByRole('button', { name: /^Delete provenance record / }));
    const group = within(card).getByRole('group', { name: /^Confirm deleting provenance record / });
    expect(group.textContent).toContain(ON_CHAIN_NOTICE);
    expect(group.textContent).toContain('Base Sepolia');
    expect(group.textContent).toContain(ACCOUNT_UNAFFECTED);
  });

  it('deletes the record in the cloud after the confirmation, and nothing before it', async () => {
    const user = userEvent.setup();
    const fake = await seeded();
    expect(fake.backend.rows('provenance_events')).toHaveLength(2);
    const card = firstOf(screen.getAllByTestId('event-card'));
    await user.click(within(card).getByRole('button', { name: /^Delete provenance record / }));
    expect(fake.backend.rows('provenance_events')).toHaveLength(2);
    await user.click(within(card).getByRole('button', { name: /^Confirm delete of provenance/ }));
    await waitFor(() => {
      expect(fake.backend.rows('provenance_events')).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.getAllByTestId('event-card')).toHaveLength(1);
    });
    noAccountDeletion();
  });

  it('keeps the record and names the administrator when the platform refuses the deletion as full', async () => {
    const user = userEvent.setup();
    const fake = await seeded();
    fake.backend.failNext({
      table: 'provenance_events',
      operation: 'delete',
      status: 402,
      error: { code: '', message: 'quota', details: '', hint: '' },
    });
    const card = firstOf(screen.getAllByTestId('event-card'));
    await user.click(within(card).getByRole('button', { name: /^Delete provenance record / }));
    await user.click(within(card).getByRole('button', { name: /^Confirm delete of provenance/ }));
    const alert = await within(card).findByRole('alert');
    expect(alert.textContent).toMatch(/administrator/);
    expect(alert.textContent).toContain(ACCOUNT_UNAFFECTED);
    expect(fake.backend.rows('provenance_events')).toHaveLength(2);
    expect(current().capacity.getState().blocked?.deletionRefused).toBe(true);
  });
});

describe('Data and Storage: delete all my data and kept files', () => {
  async function twoAccounts() {
    const fake = createFakeCloudBackend();
    const other = fake.cloud.forUser(OTHER_USER);
    value(await other.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(await other.repositories.provenance.appendEvent(sealed(9, W1)));
    mount(
      <Seeded
        seed={async (stores) => {
          const world = await addWorld(
            stores,
            'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            'cloud-synced',
          );
          value(await stores.repositories.provenance.appendEvent(sealed(1, world.id)));
          const [kept] = await cloudOf(stores).sourceFiles.retain(world.id, [
            {
              role: 'entities',
              name: 'entities.csv',
              file: new Blob(['a\n1\n'], { type: 'text/csv' }),
            },
          ]);
          expect(kept?.status).toBe('stored');
        }}
      >
        {() => <DataAndStoragePanel />}
      </Seeded>,
      fake,
      TEST_USER,
    );
    await screen.findByText('entities.csv');
    return fake;
  }

  it('has a deletion control that says the account is unaffected, and no control that deletes the account', async () => {
    await twoAccounts();
    const section = screen.getByRole('heading', { name: 'Delete all my data' }).closest('section');
    expect(section?.textContent).toContain(ACCOUNT_UNAFFECTED);
    noAccountDeletion();
  });

  it('does nothing until the phrase is typed and confirmed, then removes files first and rows after, for this user only', async () => {
    const user = userEvent.setup();
    const fake = await twoAccounts();
    expect(fake.storage.objects()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Delete all my data' }));
    const group = screen.getByRole('group', { name: 'Confirm Delete all my data' });
    expect(group.textContent).toContain(ON_CHAIN_NOTICE);
    expect(group.textContent).toMatch(/Your account is unaffected/);
    const confirm = within(group).getByRole<HTMLButtonElement>('button', {
      name: 'Confirm delete all my data',
    });
    expect(confirm.disabled).toBe(true);
    await user.type(within(group).getByLabelText(/Type/), 'delete everything');
    expect(confirm.disabled).toBe(true);
    expect(fake.storage.objects()).toHaveLength(1);
    await user.clear(within(group).getByLabelText(/Type/));
    await user.type(within(group).getByLabelText(/Type/), DELETE_ALL_PHRASE);
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);

    const result = await screen.findByText('All of your application data was deleted.');
    const status = result.closest('[data-testid="delete-all-result"]');
    expect(status?.textContent).toContain(ON_CHAIN_NOTICE);
    expect(status?.textContent).toContain(ACCOUNT_UNAFFECTED);
    expect(fake.storage.objects()).toHaveLength(0);
    const own = (t: string) => fake.backend.rows(t).filter((r) => r.user_id === TEST_USER);
    for (const t of ['worlds', 'provenance_events', 'source_files']) expect(own(t)).toEqual([]);
    // the other account's data is untouched
    expect(fake.backend.rows('worlds').filter((r) => r.user_id === OTHER_USER)).toHaveLength(1);
    expect(
      fake.backend.rows('provenance_events').filter((r) => r.user_id === OTHER_USER),
    ).toHaveLength(1);
    noAccountDeletion();
  });

  it('reports files it could not remove, and the capacity block', async () => {
    const user = userEvent.setup();
    const fake = await twoAccounts();
    fake.storage.failNext({
      operation: 'remove',
      times: 10,
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    await user.click(screen.getByRole('button', { name: 'Delete all my data' }));
    await user.type(screen.getByLabelText(/Type/), DELETE_ALL_PHRASE);
    await user.click(screen.getByRole('button', { name: 'Confirm delete all my data' }));
    const text = (await screen.findByText(/Not everything could be deleted/)).closest(
      '[data-testid="delete-all-result"]',
    )?.textContent;
    expect(text).toMatch(/1 stored file could not be removed/);
    expect(text).toMatch(/administrator/);
    expect(text).toContain(ACCOUNT_UNAFFECTED);
    expect(fake.storage.objects()).toHaveLength(1);
    expect(fake.backend.rows('worlds').filter((r) => r.user_id === TEST_USER)).toEqual([]);
    expect(current().capacity.getState().blocked?.deletionRefused).toBe(true);
  });

  it('deletes one kept file after a confirmation that says the account is unaffected', async () => {
    const user = userEvent.setup();
    const fake = await twoAccounts();
    await user.click(screen.getByRole('button', { name: 'Delete kept file entities.csv' }));
    const group = screen.getByRole('group', { name: 'Confirm deleting entities.csv' });
    expect(group.textContent).toContain(ACCOUNT_UNAFFECTED);
    expect(fake.storage.objects()).toHaveLength(1);
    await user.click(within(group).getByRole('button', { name: 'Confirm delete of entities.csv' }));
    await screen.findByText(/“entities.csv” was deleted\. Your account is unaffected/);
    expect(fake.storage.objects()).toHaveLength(0);
    expect(fake.backend.rows('source_files')).toHaveLength(0);
    expect(fake.backend.rows('worlds').filter((r) => r.user_id === TEST_USER)).toHaveLength(1);
  });

  it('has no accessibility violations with the confirmation open', async () => {
    const user = userEvent.setup();
    await twoAccounts();
    await user.click(screen.getByRole('button', { name: 'Delete all my data' }));
    const result = await axe.run(document.body, { rules: { region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});
