import { useMemo } from 'react';
import { countTypes, type TypeCount } from '../../adapters/flow/filters';
import { buildGraph } from '../../core/graph';
import type { World } from '../../core/model/types';
import { Link } from '../router/Link';
import { LocationBadge, SyntheticLabel } from '../worlds/LocationBadge';
import { useSelectedWorld } from '../worlds/useSelectedWorld';
import { buttonClass, secondaryButtonClass } from '../public/FormField';
import { WorldLoadError } from '../worlds/WorldLoadError';
import { useProtectedStores, useStoreSelector } from '../../state';
import { NETWORK_LABEL, walletStatusText } from '../wallet/walletText';
import { ProvenanceSummaryPanel } from './provenance/ProvenanceSummaryPanel';

const SHORT_HASH_CHARS = 10;

/** Shortened hash for display, e.g. 0x1234abcd…cdef. The full value is never needed here. */
function shortHash(hash: string): string {
  return hash.length <= SHORT_HASH_CHARS + 6
    ? hash
    : `${hash.slice(0, SHORT_HASH_CHARS)}...${hash.slice(-4)}`;
}

function TypeList({ title, items }: { title: string; items: readonly TypeCount[] }) {
  return (
    <div>
      <h4 className="font-medium">{title}</h4>
      {items.length === 0 ? (
        <p className="text-fg-muted">None</p>
      ) : (
        <ul className="list-disc pl-5">
          {items.map((t) => (
            <li key={t.type}>
              {t.label}: {t.count}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Panel({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2 rounded-md border border-border p-4">
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function WorldSummary({
  world,
  location,
}: {
  world: World;
  location: Parameters<typeof LocationBadge>[0]['location'];
}) {
  const graph = useMemo(() => buildGraph(world), [world]);
  const types = useMemo(() => countTypes(world), [world]);
  const stores = useProtectedStores();
  const wallet = useStoreSelector(stores.wallet, (s) => s);
  return (
    <>
      <Panel id="dash-counts" title="Counts">
        {graph.ok ? (
          <p data-testid="dash-counts">
            {graph.value.index.entityKeys.length} entities,{' '}
            {graph.value.index.relationshipKeys.length} relationships
          </p>
        ) : (
          <p role="alert">The world has data problems, so counts are not available.</p>
        )}
        <div className="grid gap-4 sm:grid-cols-2" data-testid="dash-types">
          <TypeList title="Entity types" items={types.entityTypes} />
          <TypeList title="Relationship types" items={types.relationshipTypes} />
        </div>
      </Panel>
      <Panel id="dash-scenario" title="Scenario">
        <p>Scenario status: none. No scenario is active.</p>
      </Panel>
      <Panel id="dash-sync" title="Location and sync">
        <p>
          <LocationBadge location={location} />
        </p>
        <p>Sync status: not available yet.</p>
        <p>Import date: {new Date(world.createdAt).toLocaleDateString('en-GB')}</p>
        <p>
          Dataset hash:{' '}
          {world.datasetHash ? (
            <code title={world.datasetHash}>{shortHash(world.datasetHash)}</code>
          ) : (
            'not available'
          )}
        </p>
      </Panel>
      <Panel id="dash-prov" title="Provenance">
        <ProvenanceSummaryPanel
          repository={stores.repositories.provenance}
          worldId={world.id}
          walletConnected={wallet.status === 'connected' || wallet.status === 'wrong_network'}
        />
      </Panel>
      <Panel id="dash-wallet" title="Wallet and network">
        <p data-testid="dash-wallet">{walletStatusText(wallet)}</p>
        <p>
          {wallet.status === 'connected'
            ? `Network: ${NETWORK_LABEL}.`
            : wallet.status === 'wrong_network'
              ? 'Base Sepolia (chain id 84532) is required to submit. Switch the network in the wallet panel.'
              : 'Records can be created now. Submitting to Base Sepolia needs a connected wallet.'}
        </p>
      </Panel>
    </>
  );
}

function NoWorld() {
  return (
    <div className="space-y-4" data-testid="no-world">
      <p>No world selected. Load the sample or import CSV files to create one.</p>
      <p className="flex flex-wrap gap-3">
        <Link to="/app/import" className={buttonClass}>
          Load sample
        </Link>
        <Link to="/app/import" className={secondaryButtonClass}>
          Import CSV
        </Link>
      </p>
    </div>
  );
}

export default function DashboardView() {
  const selected = useSelectedWorld();
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Dashboard
      </h1>
      <p className="max-w-prose text-fg-muted">Overview of the selected world.</p>
      {selected.status === 'empty' ? (
        <NoWorld />
      ) : (
        <div className="space-y-4" data-testid="selected-world">
          <h2 className="text-lg font-semibold">{selected.item.summary.name}</h2>
          <p className="flex flex-wrap items-center gap-2">
            <LocationBadge location={selected.item.location} />
            {selected.item.summary.isSynthetic && <SyntheticLabel />}
          </p>
          {selected.status === 'ready' ? (
            <WorldSummary world={selected.world} location={selected.item.location} />
          ) : selected.status === 'error' ? (
            <WorldLoadError notOnDevice={selected.notOnDevice} />
          ) : (
            <p role="status">Loading world</p>
          )}
        </div>
      )}
    </section>
  );
}
