import {
  createSyncStore,
  useOptionalProtectedStores,
  useStoreSelector,
  type WorldLocation,
} from '../../state';
import { useOnline } from '../connectivity';
import { worldSyncState } from '../shell/syncDisplay';
import { SYNC_STATE_ICON } from '../shell/syncIcons';

const EMPTY_SYNC = createSyncStore();

/**
 * The sync state of one world, with an icon and text (R-17.3). Nothing is shown for a world that is
 * never synced (the sample, a session-only world), and nothing without device sync.
 */
export function WorldSyncState({
  worldId,
  location,
}: {
  worldId: string;
  location: WorldLocation;
}) {
  const stores = useOptionalProtectedStores();
  const status = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.status);
  const operations = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.operations);
  const online = useOnline();
  if (!stores?.deviceSync) return null;
  const state = worldSyncState({
    location,
    status: !online && status !== 'syncing' ? 'offline' : status,
    operations,
    worldId,
  });
  if (!state) return null;
  const Icon = SYNC_STATE_ICON[state.kind];
  return (
    <span
      data-sync-state={state.kind}
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs text-fg-muted"
    >
      <Icon aria-hidden="true" size={12} />
      {state.text}
    </span>
  );
}
