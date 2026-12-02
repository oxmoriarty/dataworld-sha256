import { parseCsvFile } from '../../adapters/csv/parseInWorker';
import type { World } from '../../core/model/types';
import { summarizeWorld, useProtectedStores, worldActions } from '../../state';
import { locationOfNewWorld } from '../worlds/worldLocation';
import { ImportFlow } from './import/ImportFlow';
import { SampleLoader } from './import/SampleLoader';

export default function ImportView() {
  const stores = useProtectedStores();
  const register = (world: World) => {
    worldActions.addWorld(stores.world, summarizeWorld(world), locationOfNewWorld(world));
  };
  return (
    <section aria-labelledby="view-title" className="space-y-6">
      <div className="space-y-2">
        <h1 id="view-title" className="text-2xl font-semibold">
          Import
        </h1>
        <p className="max-w-prose text-fg-muted">
          Import a world from CSV files. Choose the files, check the column mapping and the preview,
          then confirm.
        </p>
      </div>
      <SampleLoader
        key={`sample-${stores.userId}`}
        repository={stores.repositories.worlds}
        parseFile={(file, options) => parseCsvFile(file, options)}
        onLoaded={register}
      />
      <ImportFlow
        key={stores.userId}
        onCommitted={register}
        repository={stores.repositories.worlds}
        parseFile={(file, options) => parseCsvFile(file, options)}
      />
    </section>
  );
}
