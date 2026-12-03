import { Link } from '../router/Link';
import { LocationBadge, SyntheticLabel } from './LocationBadge';
import { WorldSyncState } from './WorldSyncState';
import { useSelectedWorld } from './useSelectedWorld';
import { WorldLoadError } from './WorldLoadError';

/** Shared body of the Explorer and Dashboard stubs: identity and counts of the selected world only. */
export function SelectedWorldView({ title, description }: { title: string; description: string }) {
  const selected = useSelectedWorld();
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        {title}
      </h1>
      <p className="max-w-prose text-fg-muted">{description}</p>
      {selected.status === 'empty' ? (
        <div className="space-y-2" data-testid="no-world">
          <p>No world selected. Load the sample or import CSV files to create one.</p>
          <Link to="/app/import" className="underline">
            Go to Import
          </Link>
        </div>
      ) : (
        <div className="space-y-2" data-testid="selected-world">
          <h2 className="text-lg font-semibold">{selected.item.summary.name}</h2>
          <p className="flex flex-wrap items-center gap-2">
            <LocationBadge location={selected.item.location} />
            <WorldSyncState worldId={selected.item.summary.id} location={selected.item.location} />
            {selected.item.summary.isSynthetic && <SyntheticLabel />}
          </p>
          {selected.status === 'ready' ? (
            <p>
              {selected.world.entities.length} entities, {selected.world.relationships.length}{' '}
              relationships
            </p>
          ) : selected.status === 'error' ? (
            <WorldLoadError notOnDevice={selected.notOnDevice} />
          ) : (
            <p role="status">Loading world</p>
          )}
        </div>
      )}
      <p className="inline-block rounded-md border border-border bg-surface-subtle px-3 py-1 text-sm text-fg-muted">
        Placeholder view. Not implemented yet.
      </p>
    </section>
  );
}
