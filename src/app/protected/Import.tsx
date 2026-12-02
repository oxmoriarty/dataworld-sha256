import { parseCsvFile } from '../../adapters/csv/parseInWorker';
import { useProtectedStores } from '../../state';
import { ImportFlow } from './import/ImportFlow';
import { SampleLoader } from './import/SampleLoader';

export default function ImportView() {
  const stores = useProtectedStores();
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
      />
      <ImportFlow
        key={stores.userId}
        repository={stores.repositories.worlds}
        parseFile={(file, options) => parseCsvFile(file, options)}
      />
    </section>
  );
}
