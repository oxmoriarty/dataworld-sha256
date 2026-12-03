import { useEffect, useRef, useState } from 'react';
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
  /** `notOnDevice`: the read failed offline, so the world is not stored on this device (R-16.3 AC3). */
  | { status: 'error'; item: WorldListItem; notOnDevice: boolean }
  | { status: 'ready'; item: WorldListItem; world: World };

/**
 * The selected world, read from the repository. A selection whose world is gone is removed from
 * the store, so the view falls back to the empty state instead of showing stale data. Selecting the
 * world again after a failed read retries the read (design 16.13); selecting a world that is
 * already loaded does not read it again.
 */
export function useSelectedWorld(): SelectedWorld {
  const stores = useProtectedStores();
  const activeId = useStoreSelector(stores.world, (s) => s.activeWorldId);
  const item = useStoreSelector(stores.world, (s) =>
    s.worlds.find((w) => w.summary.id === s.activeWorldId),
  );
  const [loaded, setLoaded] = useState<World | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [failedOffline, setFailedOffline] = useState(false);
  const selections = useStoreSelector(stores.world, (s) => s.selections);
  const revision = item?.summary.revision;
  /** The world and revision that were read successfully. */
  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    if (activeId === null) return;
    const key = `${activeId}@${String(revision)}`;
    if (loadedKey.current === key) return;
    let live = true;
    void stores.repositories.worlds.getWorld(activeId).then((result) => {
      if (!live) return;
      if (result.ok) {
        loadedKey.current = key;
        setLoaded(result.value);
      } else if (result.error.kind === 'not_found') {
        worldActions.removeWorld(stores.world, activeId);
      } else {
        setFailedOffline(
          result.error.kind === 'unavailable' &&
            (globalThis.navigator as Navigator | undefined)?.onLine === false,
        );
        setFailedId(`${key}#${String(selections)}`);
      }
    });
    return () => {
      live = false;
    };
  }, [stores, activeId, revision, selections]);

  // An active id with no list entry is invalid: clear it.
  useEffect(() => {
    if (activeId !== null && !item) worldActions.setActiveWorld(stores.world, null);
  }, [stores, activeId, item]);

  if (!item) return { status: 'empty' };
  if (failedId === `${item.summary.id}@${String(revision)}#${String(selections)}`)
    return { status: 'error', item, notOnDevice: failedOffline };
  if (loaded?.id !== item.summary.id) return { status: 'loading', item };
  return { status: 'ready', item, world: loaded };
}
