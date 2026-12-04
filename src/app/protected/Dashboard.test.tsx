// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCsvText } from '../../adapters/csv/parseCsv';
import { buildGraph } from '../../core/graph';
import type { NewWorld, World } from '../../core/model/types';
import { loadSample, type SampleFetch, type SampleParse } from '../../services/importer/loadSample';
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
import {
  FLOW_TYPES,
  LARGE_FIXTURE,
  generateGraph,
} from '../../testing/graph-fixtures/generateGraph';
import { createProvenanceRecord } from '../../services/provenance/createRecord';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { MockProvider } from '../../testing/wallet/mockProvider';
import { locationOfNewWorld } from '../worlds/worldLocation';
import DashboardView from './Dashboard';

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

function setup() {
  window.history.replaceState(null, '', '/app');
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>
          <Probe />
          <main>
            <DashboardView />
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
  });
  return result.value;
}

const read = (name: string): string =>
  readFileSync(path.resolve(process.cwd(), 'src/data/sample', `${name}.csv`), 'utf8');
const fetchFile: SampleFetch = (url) =>
  Promise.resolve({
    ok: true,
    status: 200,
    text: () => Promise.resolve(read(url.endsWith('entities.csv') ? 'entities' : 'relationships')),
  });
const parseFile: SampleParse = async (file, options) =>
  parseCsvText(await file.text(), { ...options });

async function sampleInput(): Promise<NewWorld> {
  const r = await loadSample({
    repository: {
      createWorld: (w: NewWorld) => Promise.resolve({ ok: true, value: w as World }),
    } as never,
    parseFile,
    fetchFile,
    newId: () => 'sample-1',
  });
  if (!r.ok) throw new Error('sample failed');
  return r.value;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/app');
});
afterEach(cleanup);

describe('Dashboard', () => {
  it('offers Load sample and Import CSV when no world is loaded', async () => {
    setup();
    expect((await screen.findByRole('link', { name: 'Load sample' })).getAttribute('href')).toBe(
      '/app/import',
    );
    expect(screen.getByRole('link', { name: 'Import CSV' }).getAttribute('href')).toBe(
      '/app/import',
    );
    expect(screen.queryByTestId('selected-world')).toBeNull();
  });

  it('shows counts equal to the sample graph counts, per type, and placeholders', async () => {
    setup();
    await screen.findByTestId('no-world');
    const world = await add(await sampleInput());
    const graph = buildGraph(world);
    if (!graph.ok) throw new Error('graph');
    await waitFor(() => {
      expect(screen.getByTestId('dash-counts').textContent).toBe('45 entities, 75 relationships');
    });
    expect(graph.value.index.entityKeys).toHaveLength(45);
    expect(graph.value.index.relationshipKeys).toHaveLength(75);

    const types = screen.getByTestId('dash-types');
    const sum = (heading: string) =>
      within(within(types).getByRole('heading', { name: heading }).closest('div') ?? types)
        .getAllByRole('listitem')
        .reduce((n, li) => n + Number(/(\d+)$/.exec(li.textContent)?.[1]), 0);
    expect(sum('Entity types')).toBe(45);
    expect(sum('Relationship types')).toBe(75);
    const firstType = world.entities[0];
    if (!firstType) throw new Error('empty');
    const expected = world.entities.filter((e) => e.type === firstType.type).length;
    expect(within(types).getByText(`${firstType.typeLabel}: ${String(expected)}`)).toBeTruthy();

    const text = screen.getByTestId('selected-world').textContent;
    expect(text).toContain('Synthetic data');
    expect(text).toContain('Scenario status: none');
    expect(text).toContain('Sync status: not available yet');
    expect(text).toContain('Wallet: not connected');
    expect(text).toContain('Records can be created now');
    expect(text).toContain('Base Sepolia needs a connected wallet');
  });

  it('shows an empty provenance state that does not imply anchoring', async () => {
    setup();
    await add({ ...(await sampleInput()), id: 'w9' });
    const empty = await screen.findByTestId('dash-prov-empty');
    expect(empty.textContent).toContain('No provenance records yet');
    expect(empty.textContent).toContain('Nothing has been recorded or anchored');
    expect(empty.textContent).not.toMatch(/anchored on|verified|submitted to/i);
  });

  it('counts the stored records by derived status and lists the five most recent with links', async () => {
    setup();
    // The records are stored before the world is shown, as they are after a reload.
    const created = await current().repositories.worlds.createWorld({
      ...(await sampleInput()),
      id: 'w8',
    });
    if (!created.ok) throw new Error('world');
    const world = created.value;
    const repo = current().repositories.provenance;
    const contract = `0x${'33'.repeat(20)}` as const;
    const submitter = `0x${'44'.repeat(20)}` as const;
    let n = 0;
    // Six records: local, local, submitted, confirmed, failed and verified.
    const plan: readonly ('local' | 'submitted' | 'confirmed' | 'failed' | 'verified')[] = [
      'local',
      'local',
      'submitted',
      'confirmed',
      'failed',
      'verified',
    ];
    const ids: string[] = [];
    for (const status of plan) {
      n += 1;
      const created = await createProvenanceRecord(
        repo,
        world,
        { type: 'dataset_snapshot' },
        {
          keccak256: referenceKeccak256,
          randomBytes: (len) => new Uint8Array(len).fill(n),
          now: () => 1_700_000_000 + n,
          newId: () => `00000000-0000-4000-8000-00000000000${String(n)}`,
        },
      );
      if (!created.ok) throw new Error('record');
      ids.push(created.value.id);
      if (status === 'local') continue;
      const tx = {
        id: `10000000-0000-4000-8000-00000000000${String(n)}`,
        txHash: `0x${String(n).repeat(64)}` as const,
        chainId: 84532 as const,
        contract,
        submitter,
        submittedAt: 1_700_000_100 + n,
        receipt:
          status === 'submitted'
            ? ('pending' as const)
            : status === 'failed'
              ? ('reverted' as const)
              : ('success' as const),
        ...(status === 'submitted' ? {} : { blockNumber: '9' }),
      };
      await repo.addTransaction(created.value.id, tx);
      if (status === 'verified') {
        await repo.addVerification(created.value.id, {
          id: `20000000-0000-4000-8000-00000000000${String(n)}`,
          checkedAt: 1_700_000_900,
          chainId: 84532,
          contract,
          submitter,
          blockNumber: '12',
          result: 'match',
          onchainTimestamp: '1700000500',
        });
      }
    }
    act(() => {
      worldActions.addWorld(current().world, summarizeWorld(world), locationOfNewWorld(world));
    });
    const counts = await screen.findByTestId('dash-prov-counts');
    const byStatus: Record<string, string | null> = {};
    for (const li of within(counts).getAllByRole('listitem')) {
      byStatus[li.getAttribute('data-status') ?? ''] = li.textContent;
    }
    expect(byStatus).toEqual({
      local: 'Local only: 2',
      submitted: 'Submitted: 1',
      confirmed: 'Confirmed: 1',
      verified: 'Verified: 1',
      failed: 'Failed: 1',
    });
    expect(screen.getByTestId('dash-prov-total').textContent).toBe('6 records');
    const recent = within(screen.getByTestId('dash-prov-recent')).getAllByRole('listitem');
    expect(recent).toHaveLength(5);
    // Newest first; the oldest record is left out.
    const links = recent.map((li) => within(li).getByRole('link').getAttribute('href'));
    expect(links).toEqual(
      ids
        .slice(1)
        .reverse()
        .map((id) => `/app/provenance#event-${id}`),
    );
    expect(screen.queryByTestId('dash-prov-empty')).toBeNull();
  });

  it('shows the wallet and network status from the wallet store', async () => {
    setup();
    await add({ ...(await sampleInput()), id: 'w7' });
    expect((await screen.findByTestId('dash-wallet')).textContent).toBe('Wallet: not connected');
    const provider = new MockProvider({ accounts: ['0xabcdef0123456789abcdef0123456789abcdef01'] });
    await act(async () => {
      await current().wallet.connect({
        id: 'w',
        name: 'Mock',
        icon: null,
        rdns: null,
        source: 'eip6963',
        provider,
      });
    });
    expect(screen.getByTestId('dash-wallet').textContent).toBe(
      'Wallet: 0xabcd...ef01 on Base Sepolia',
    );
    expect(screen.getByTestId('dash-prov-empty').textContent).not.toContain(
      'needs a connected wallet',
    );
  });

  it('works for a world above the 2,000-node render threshold', async () => {
    setup();
    const f = generateGraph(LARGE_FIXTURE);
    await add({
      id: 'large',
      name: 'Large',
      sourceLabel: 'fixture',
      isSynthetic: true,
      schemaVersion: 1,
      flowTypes: FLOW_TYPES,
      entities: f.entities,
      relationships: f.relationships,
    });
    await waitFor(() => {
      expect(screen.getByTestId('dash-counts').textContent).toBe(
        `${String(f.entities.length)} entities, ${String(f.relationships.length)} relationships`,
      );
    });
  });

  it('has no axe violations in the empty and loaded states', async () => {
    const { container } = setup();
    await screen.findByTestId('no-world');
    expect((await axe.run(container)).violations).toEqual([]);
    await add({ ...(await sampleInput()), id: 'w9' });
    await screen.findByTestId('dash-counts');
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
