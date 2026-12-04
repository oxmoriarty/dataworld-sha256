// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGraph } from '../../core/graph';
import type { NewWorld, World } from '../../core/model/types';
import { computeScenarioResult } from '../../core/simulation';
import { parseVerificationBundle } from '../../core/verifier';
import {
  ProtectedStoresGate,
  provenanceActions,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  scenarioActions,
  sessionActions,
  summarizeWorld,
  useProtectedStores,
  worldActions,
  type ProtectedStores,
} from '../../state';
import { TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { makeWorld } from '../../testing/repository-contract';
import { SAMPLE_SOURCE_LABEL } from '../../services/importer/loadSample';
import { downloadTextFile } from '../worlds/downloadFile';
import { createProvenanceRecord } from '../../services/provenance/createRecord';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { locationOfNewWorld } from '../worlds/worldLocation';
import ProvenanceView from './Provenance';

vi.mock('../worlds/downloadFile', () => ({ downloadTextFile: vi.fn() }));
const download = vi.mocked(downloadTextFile);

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
            <ProvenanceView />
          </main>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

async function add(input: NewWorld): Promise<World> {
  const result = await current().repositories.worlds.createWorld(input);
  if (!result.ok) throw new Error('create failed');
  act(() => {
    worldActions.addWorld(
      current().world,
      summarizeWorld(result.value),
      locationOfNewWorld(result.value),
    );
    worldActions.setActiveWorld(current().world, result.value.id);
  });
  return result.value;
}

let ethereumReads = 0;
beforeEach(() => {
  ethereumReads = 0;
  // A wallet provider must never be looked at. Any read of window.ethereum is counted.
  Object.defineProperty(window, 'ethereum', {
    configurable: true,
    get: () => {
      ethereumReads += 1;
      return undefined;
    },
  });
  window.history.replaceState(null, '', '/app/provenance');
});
afterEach(() => {
  cleanup();
  download.mockClear();
  Reflect.deleteProperty(window, 'ethereum');
});

/** Makes the list load report two failed records, as the repository does for damaged ones. */
function FailingList({
  failed,
  reason = 'hash_mismatch',
}: {
  failed: number;
  reason?: 'hash_mismatch' | 'invalid_record';
}) {
  const stores = useProtectedStores();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const repo = stores.repositories.provenance;
    const real = repo.listEvents.bind(repo);
    vi.spyOn(repo, 'listEvents').mockImplementation(async (filter) => {
      const r = await real(filter);
      if (!r.ok) return r;
      return {
        ok: true,
        value: {
          events: r.value.events,
          failed: Array.from({ length: failed }, (_, i) => ({
            id: `bad-${String(i)}`,
            reason,
          })),
        },
      };
    });
  }, [stores, failed, reason]);
  return null;
}

function setupFailing(
  failed: number,
  reason: 'hash_mismatch' | 'invalid_record' = 'hash_mismatch',
) {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>
          <FailingList failed={failed} reason={reason} />
          <main>
            <ProvenanceView />
          </main>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

describe('records that fail the integrity check', () => {
  it('warns with the count for one record and shows no records', async () => {
    setupFailing(1);
    const warning = await screen.findByTestId('failed-records');
    expect(warning.textContent).toBe('1 record failed its integrity check.');
    expect(screen.queryByTestId('event-card')).toBeNull();
  });

  it('warns with the count for several records', async () => {
    setupFailing(3);
    expect((await screen.findByTestId('failed-records')).textContent).toBe(
      '3 records failed their integrity check.',
    );
  });

  it('warns that a record could not be read, apart from integrity failures', async () => {
    setupFailing(1, 'invalid_record');
    expect((await screen.findByTestId('unreadable-records')).textContent).toBe(
      '1 record could not be read.',
    );
    expect(screen.queryByTestId('failed-records')).toBeNull();
  });

  it('warns with the count for several records that could not be read', async () => {
    setupFailing(2, 'invalid_record');
    expect((await screen.findByTestId('unreadable-records')).textContent).toBe(
      '2 records could not be read.',
    );
    expect(screen.queryByTestId('event-card')).toBeNull();
  });

  it('shows no warning when every record passes', async () => {
    setup();
    await screen.findByTestId('no-events');
    expect(screen.queryByTestId('failed-records')).toBeNull();
  });
});

describe('Provenance view without a wallet', () => {
  it('asks for a world when none is selected', async () => {
    setup();
    expect(await screen.findByTestId('no-world')).toBeTruthy();
    expect(screen.getByTestId('no-events')).toBeTruthy();
  });

  it('creates a dataset snapshot, shows it as local and states where it was saved', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(makeWorld());
    await user.click(await screen.findByRole('button', { name: 'Create record' }));
    const outcome = screen.getByTestId('create-outcome');
    await waitFor(() => {
      expect(outcome.textContent).toContain('Kept for this session only');
    });
    // Memory-only storage never claims the account or the cloud.
    expect(outcome.textContent).not.toContain('Saved to your account');
    expect(outcome.textContent).toContain('No wallet was needed');
    expect(within(outcome).getByTestId('create-salt-warning').textContent).toContain(
      'anyone who holds the verification bundle',
    );
    const card = await screen.findByTestId('event-card');
    expect(within(card).getByTestId('status-chip').getAttribute('data-status')).toBe('local');
    expect(within(card).getByTestId('status-chip').textContent).toBe('Local only');
    expect(within(card).getByTestId('event-hash').textContent).toMatch(/^0x[0-9a-f]{64}$/);
    expect(ethereumReads).toBe(0);
    const stored = await current().repositories.provenance.listEvents();
    expect(stored.ok && stored.value.events).toHaveLength(1);
  });

  it('shows the payload, and the salt only with its warning', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(makeWorld());
    await user.click(await screen.findByRole('button', { name: 'Create record' }));
    const card = await screen.findByTestId('event-card');
    const payload = within(card).getByTestId('payload');
    expect(payload.textContent).toContain('"counts"');
    expect(payload.textContent).toContain('"datasetHash"');
    const warning = within(card).getByTestId('salt-warning');
    expect(warning.textContent).toContain('Keep the salt private');
    expect(warning.textContent).toContain('until you decide to share it');
    expect(within(card).getByTestId('salt').textContent).toMatch(/^0x[0-9a-f]{64}$/);
    expect(payload.textContent).not.toContain(within(card).getByTestId('salt').textContent);
  });

  it('disables bundle export, with the reason, for a record that was never submitted', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(makeWorld());
    await user.click(await screen.findByRole('button', { name: 'Create record' }));
    const card = await screen.findByTestId('event-card');
    const button = within(card).getByRole<HTMLButtonElement>('button', {
      name: 'Export verification bundle',
    });
    expect(button.disabled).toBe(true);
    expect(within(card).getByTestId('export-unavailable').textContent).toContain(
      'has not been submitted to Base Sepolia',
    );
  });

  it('exports a bundle after a warning, for a record that has a transaction', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(makeWorld());
    await user.click(await screen.findByRole('button', { name: 'Create record' }));
    const card = await screen.findByTestId('event-card');
    const id = card.getAttribute('data-event-id') ?? '';
    // A transaction fact as a later step would record it; this task never writes one.
    const added = await current().repositories.provenance.addTransaction(id, {
      id: 'tx-1',
      txHash: `0x${'1'.repeat(64)}`,
      chainId: 84532,
      contract: `0x${'c'.repeat(40)}`,
      submitter: `0x${'a'.repeat(40)}`,
      submittedAt: 1_700_000_100,
      receipt: 'success',
      blockNumber: '5',
    });
    expect(added.ok).toBe(true);
    const fresh = await current().repositories.provenance.getEvent(id);
    if (!fresh.ok) throw new Error('event');
    act(() => {
      provenanceActions.setEvents(current().provenance, [fresh.value]);
    });
    const open = await screen.findByRole('button', { name: 'Export verification bundle' });
    await user.click(open);
    const warning = screen.getByTestId('export-warning');
    expect(warning.textContent).toContain('private salt');
    expect(warning.textContent).toContain('Share it deliberately');
    expect(download).not.toHaveBeenCalled();
    await user.click(within(warning).getByRole('button', { name: 'Download bundle' }));
    expect(download).toHaveBeenCalledTimes(1);
    const [filename, text, type] = download.mock.calls[0] ?? [];
    expect(filename).toMatch(/^dataworld-bundle-[0-9a-f]{12}\.json$/);
    expect(type).toBe('application/json');
    const parsed = parseVerificationBundle(String(text));
    expect(parsed.ok).toBe(true);
    expect(String(text)).not.toContain('world-1');
    expect(String(text)).not.toContain(id);
    expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
  });

  it('fills the entity from the link and rejects an unknown key or an unchanged state', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/app/provenance?new=entity_state_change&entity=a');
    setup();
    await screen.findByTestId('no-world');
    await add(makeWorld());
    const key = await screen.findByLabelText<HTMLInputElement>('Entity key');
    expect(key.value).toBe('a');
    await user.clear(key);
    await user.type(key, 'nope');
    await user.click(screen.getByRole('button', { name: 'Create record' }));
    expect(screen.getByText(/not an entity in the selected world/)).toBeTruthy();
    expect(screen.queryByTestId('event-card')).toBeNull();

    await user.clear(key);
    await user.type(key, 'a');
    await user.selectOptions(screen.getByLabelText('New state'), 'operational');
    await user.click(screen.getByRole('button', { name: 'Create record' }));
    expect((await screen.findByTestId('create-failed')).textContent).toContain(
      'must differ from the previous state',
    );
    expect(screen.queryByTestId('event-card')).toBeNull();

    await user.selectOptions(screen.getByLabelText('New state'), 'offline');
    await user.type(screen.getByLabelText(/Note/), 'planned maintenance');
    await user.click(screen.getByRole('button', { name: 'Create record' }));
    const card = await screen.findByTestId('event-card');
    expect(card.textContent).toContain('Entity state change');
    expect(within(card).getByTestId('payload').textContent).toContain('planned maintenance');
    expect(card.textContent).toContain('Entity key');
    expect(ethereumReads).toBe(0);
  });

  it('needs a shown scenario for a scenario report, then records it', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/app/provenance?new=scenario_report');
    setup();
    await screen.findByTestId('no-world');
    const world = await add(makeWorld());
    const button = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Create record',
    });
    expect(button.disabled).toBe(true);
    expect(screen.getByTestId('create-blocked').textContent).toContain(
      'Run one in the Scenario Lab',
    );
    const built = buildGraph(world);
    if (!built.ok) throw new Error('graph');
    act(() => {
      scenarioActions.setActiveRun(current().scenario, {
        worldId: world.id,
        worldRevision: world.revision,
        disrupted: ['a'],
        flowTypes: ['goods'],
        result: computeScenarioResult(built.value.index, ['a'], ['goods']),
      });
    });
    await waitFor(() => {
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Create record' }).disabled,
      ).toBe(false);
    });
    await user.click(screen.getByRole('button', { name: 'Create record' }));
    const card = await screen.findByTestId('event-card');
    expect(card.textContent).toContain('Scenario report');
    expect(within(card).getByTestId('payload').textContent).toContain('"disrupted"');
  });

  it('has no accessibility violations', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId('no-world');
    await add(makeWorld());
    await user.click(await screen.findByRole('button', { name: 'Create record' }));
    await screen.findByTestId('event-card');
    const result = await axe.run(document.body, { rules: { region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Provenance view with cloud records', () => {
  it('says "Saved to your account" only after the cloud repository confirmed the save', async () => {
    const user = userEvent.setup();
    const fake = createFakeCloudBackend();
    setup(fake.cloud, TEST_USER);
    await screen.findByTestId('no-world');
    const created = await current().repositories.worlds.createWorld(
      makeWorld({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
    );
    if (!created.ok) throw new Error('cloud world');
    act(() => {
      worldActions.addWorld(current().world, summarizeWorld(created.value), 'cloud-synced');
      worldActions.setActiveWorld(current().world, created.value.id);
    });
    await user.click(await screen.findByRole('button', { name: 'Create record' }));
    await waitFor(() => {
      expect(screen.getByTestId('create-outcome').textContent).toContain('Saved to your account.');
    });
    expect(fake.backend.rows('provenance_events')).toHaveLength(1);
  });

  it('does not save, and says why, when the world exists only in this session', async () => {
    const user = userEvent.setup();
    const fake = createFakeCloudBackend();
    setup(fake.cloud, TEST_USER);
    await screen.findByTestId('no-world');
    const sample = await add(makeWorld({ sourceLabel: SAMPLE_SOURCE_LABEL, isSynthetic: true }));
    expect(current().world.getState().worlds[0]?.location).toBe('sample');
    expect(sample.isSynthetic).toBe(true);
    expect((await screen.findByTestId('create-blocked')).textContent).toContain(
      'exists only in this session',
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Create record' });
    expect(button.disabled).toBe(true);
    await user.click(button);
    expect(fake.backend.rows('provenance_events')).toHaveLength(0);
  });
});

describe('a link to one record', () => {
  it('brings that record into view once the list shows it, and lists again after a sync', async () => {
    const scroll = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    });
    try {
      const world = await (async () => {
        setup();
        await screen.findByTestId('no-world');
        return add(makeWorld());
      })();
      const created = await createProvenanceRecord(
        current().repositories.provenance,
        world,
        { type: 'dataset_snapshot' },
        {
          keccak256: referenceKeccak256,
          randomBytes: (n) => new Uint8Array(n).fill(5),
          now: () => 1_700_000_000,
          newId: () => '00000000-0000-4000-8000-0000000000aa',
        },
      );
      if (!created.ok) throw new Error('record');
      window.history.replaceState(
        null,
        '',
        '/app/provenance#event-00000000-0000-4000-8000-0000000000aa',
      );
      expect(scroll).not.toHaveBeenCalled();
      // A completed sync lists the records again (a sync can bring records from another device).
      act(() => {
        current().sync.setState((s) => ({ ...s, lastSyncedAt: 1 }));
      });
      const card = await screen.findByTestId('event-card');
      expect(card.getAttribute('id')).toBe('event-00000000-0000-4000-8000-0000000000aa');
      await waitFor(() => {
        expect(scroll).toHaveBeenCalledTimes(1);
      });
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });
});
