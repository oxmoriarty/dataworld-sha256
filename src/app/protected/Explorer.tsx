import { useProtectedStores } from '../../state';
import { Link } from '../router/Link';
import { LocationBadge, SyntheticLabel } from '../worlds/LocationBadge';
import { useSelectedWorld } from '../worlds/useSelectedWorld';
import { ExplorerCanvas } from './explorer/ExplorerCanvas';

export default function ExplorerView() {
  const selected = useSelectedWorld();
  const stores = useProtectedStores();
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Explorer
      </h1>
      {selected.status === 'empty' ? (
        <div className="space-y-2" data-testid="no-world">
          <p>No world selected. Load the sample or import CSV files to create one.</p>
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
            {selected.status === 'ready' ? (
              <p>
                {selected.world.entities.length} entities, {selected.world.relationships.length}{' '}
                relationships
              </p>
            ) : selected.status === 'error' ? (
              <p role="alert">Could not load this world. Try selecting it again.</p>
            ) : (
              <p role="status">Loading world</p>
            )}
          </div>
          {selected.status === 'ready' && (
            <ExplorerCanvas world={selected.world} layouts={stores.repositories.layouts} />
          )}
        </>
      )}
    </section>
  );
}
