import { useMemo } from 'react';
import { parseCsvFile } from '../../adapters/csv/parseInWorker';
import type { World } from '../../core/model/types';
import { useLocalData } from '../auth/LocalDataContext';
import { summarizeWorld, useProtectedStores, worldActions } from '../../state';
import { isSessionOnlyWorld } from '../../services/worlds/sessionOverlay';
import { locationOfNewWorld } from '../worlds/worldLocation';
import { ImportFlow } from './import/ImportFlow';
import type { ImportDraftStore } from './import/importDraft';
import { SampleLoader } from './import/SampleLoader';

export default function ImportView() {
  const stores = useProtectedStores();
  const localData = useLocalData();
  const userId = stores.userId;
  const register = (world: World) => {
    if (stores.cloud) {
      // Cloud worlds are written through: a created world is already in the account. The sample is
      // the exception, it stays in this session until the user copies it.
      worldActions.addWorld(
        stores.world,
        summarizeWorld(world),
        isSessionOnlyWorld(world) ? 'sample' : 'cloud-synced',
      );
      return;
    }
    // The world was just written, so the database exists and this check opens nothing new.
    void localData.isPersistent(userId).then((persistent) => {
      worldActions.addWorld(
        stores.world,
        summarizeWorld(world),
        locationOfNewWorld(world, persistent),
      );
    });
  };
  const draftStore = useMemo<ImportDraftStore>(
    () => ({
      load: () => localData.loadImportDraft(userId),
      save: (draft) => localData.saveImportDraft(userId, draft),
      clear: () => localData.clearImportDraft(userId),
      isPersistent: () => localData.isPersistent(userId),
    }),
    [localData, userId],
  );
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
        draftStore={draftStore}
        repository={stores.repositories.worlds}
        {...(stores.cloud ? { sourceFiles: stores.cloud.sourceFiles, savedToAccount: true } : {})}
        parseFile={(file, options) => parseCsvFile(file, options)}
      />
    </section>
  );
}
