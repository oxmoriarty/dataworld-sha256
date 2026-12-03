import { useEffect, useState } from 'react';
import {
  provenanceActions,
  useProtectedStores,
  useStoreSelector,
  type ActiveScenarioRun,
} from '../../state';
import { Link } from '../router/Link';
import { useLocation } from '../router/history';
import { LocationBadge, SyntheticLabel } from '../worlds/LocationBadge';
import { useSelectedWorld } from '../worlds/useSelectedWorld';
import { CreateRecordPanel } from './provenance/CreateRecordPanel';
import { EventCard } from './provenance/EventCard';
import { parseProvenanceSearch } from '../worlds/provenanceParams';
import { failedRecordsText, STORAGE_NOTE, unreadableRecordsText } from './provenance/wording';
import { WorldLoadError } from '../worlds/WorldLoadError';

type LoadState = 'loading' | 'ready' | 'error';

function useLoadedEvents(): { state: LoadState; failedCount: number; unreadableCount: number } {
  const stores = useProtectedStores();
  const [state, setState] = useState<LoadState>('loading');
  const [failedCount, setFailedCount] = useState(0);
  const [unreadableCount, setUnreadableCount] = useState(0);
  useEffect(() => {
    let live = true;
    void stores.repositories.provenance.listEvents().then((result) => {
      if (!live) return;
      if (result.ok) {
        // Only records that passed the hash check reach the store; the rest are counted, not shown.
        provenanceActions.setEvents(stores.provenance, result.value.events);
        setFailedCount(result.value.failed.filter((f) => f.reason === 'hash_mismatch').length);
        setUnreadableCount(result.value.failed.filter((f) => f.reason === 'invalid_record').length);
        setState('ready');
      } else {
        setState('error');
      }
    });
    return () => {
      live = false;
    };
  }, [stores]);
  return { state, failedCount, unreadableCount };
}

/** `/app/provenance`: create, view and export provenance records. Needs no wallet. */
export default function ProvenanceView() {
  const stores = useProtectedStores();
  const selected = useSelectedWorld();
  const { search } = useLocation();
  const request = parseProvenanceSearch(search);
  const { state: loadState, failedCount, unreadableCount } = useLoadedEvents();
  const events = useStoreSelector(stores.provenance, (s) => s.events);
  const activeRun = useStoreSelector(stores.scenario, (s) => s.activeRun);
  const run: ActiveScenarioRun | null =
    selected.status === 'ready' &&
    activeRun?.worldId === selected.world.id &&
    activeRun.worldRevision === selected.world.revision
      ? activeRun
      : null;
  const newestFirst = [...events].sort((a, b) => b.createdAt - a.createdAt);
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Provenance
      </h1>
      <p className="max-w-prose text-fg-muted">
        Records of what you declared about your data. They are created and saved here without a
        wallet. {STORAGE_NOTE[stores.provenanceStorage]}
      </p>
      {selected.status === 'empty' ? (
        <div className="space-y-2" data-testid="no-world">
          <p>No world selected. Load the sample or import CSV files to create a record.</p>
          <Link to="/app/import" className="underline">
            Go to Import
          </Link>
        </div>
      ) : (
        <>
          <div className="space-y-2" data-testid="selected-world">
            <h2 className="text-lg font-semibold">{selected.item.summary.name}</h2>
            <p className="flex flex-wrap items-center gap-2">
              <LocationBadge location={selected.item.location} />
              {selected.item.summary.isSynthetic && <SyntheticLabel />}
            </p>
          </div>
          {selected.status === 'error' ? (
            <WorldLoadError notOnDevice={selected.notOnDevice} />
          ) : selected.status === 'loading' ? (
            <p role="status">Loading world</p>
          ) : (
            <CreateRecordPanel
              key={`${selected.world.id}@${String(selected.world.revision)}`}
              world={selected.world}
              worldNotSaved={
                stores.cloud !== null &&
                (selected.item.location === 'sample' || selected.item.location === 'session')
              }
              run={run}
              initialType={request.type}
              initialEntityKey={request.entityKey}
            />
          )}
        </>
      )}
      <section aria-labelledby="prov-list-title" className="space-y-3">
        <h2 id="prov-list-title" className="text-lg font-semibold">
          Saved records
        </h2>
        {loadState === 'ready' && failedCount > 0 ? (
          <p
            role="alert"
            data-testid="failed-records"
            className="rounded-md border-2 border-fg p-3"
          >
            {failedRecordsText(failedCount)}
          </p>
        ) : null}
        {loadState === 'ready' && unreadableCount > 0 ? (
          <p
            role="alert"
            data-testid="unreadable-records"
            className="rounded-md border-2 border-fg p-3"
          >
            {unreadableRecordsText(unreadableCount)}
          </p>
        ) : null}
        {loadState === 'loading' ? (
          <p role="status">Loading records</p>
        ) : loadState === 'error' ? (
          <p role="alert">Could not load your records. Try again later.</p>
        ) : newestFirst.length === 0 ? (
          <p data-testid="no-events">No records yet.</p>
        ) : (
          <ul className="space-y-3" data-testid="event-list">
            {newestFirst.map((event) => (
              <EventCard key={event.id} event={event} />
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
