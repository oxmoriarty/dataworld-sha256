import { useEffect, useState } from 'react';
import type { World } from '../../core/model/types';
import {
  useProtectedStores,
  useStoreSelector,
  worldActions,
  type WorldListItem,
} from '../../state';

export type SelectedWorld =
  | { status: 'empty' }
  | { status: 'loading'; item: WorldListItem }
  | { status: 'error'; item: WorldListItem }
  | { status: 'ready'; item: WorldListItem; world: World };

/**
 * The selected world, read from the repository. A selection whose world is gone is removed from
 * the store, so the view falls back to the empty state instead of showing stale data.
 */
export function useSelectedWorld(): SelectedWorld {
  const stores = useProtectedStores();
  const activeId = useStoreSelector(stores.world, (s) => s.activeWorldId);
  const item = useStoreSelector(stores.world, (s) =>
    s.worlds.find((w) => w.summary.id === s.activeWorldId),
  );
  const [loaded, setLoaded] = useState<World | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const revision = item?.summary.revision;

  useEffect(() => {
    if (activeId === null) return;
    let live = true;
    void stores.repositories.worlds.getWorld(activeId).then((result) => {
      if (!live) return;
      if (result.ok) setLoaded(result.value);
      else if (result.error.kind === 'not_found') worldActions.removeWorld(stores.world, activeId);
      else setFailedId(`${activeId}@${String(revision)}`);
    });
    return () => {
      live = false;
    };
  }, [stores, activeId, revision]);

  // An active id with no list entry is invalid: clear it.
  useEffect(() => {
    if (activeId !== null && !item) worldActions.setActiveWorld(stores.world, null);
  }, [stores, activeId, item]);

  if (!item) return { status: 'empty' };
  if (failedId === `${item.summary.id}@${String(revision)}`) return { status: 'error', item };
  if (loaded?.id !== item.summary.id) return { status: 'loading', item };
  return { status: 'ready', item, world: loaded };
}
