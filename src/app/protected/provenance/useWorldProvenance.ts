import { useEffect, useState } from 'react';
import type { ProvenanceEvent } from '../../../core/model/types';
import type { ProvenanceRepository } from '../../../services/repositories';

export type WorldProvenance =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready';
      readonly events: readonly ProvenanceEvent[];
      /** Records left out because they failed the integrity check (owner decision 6). */
      readonly failedCount: number;
    };

/**
 * The records of one world, read from the repository (the device copy when offline). Only records
 * that passed the hash check are returned; the others are counted, never shown as valid.
 */
export function useWorldProvenance(
  repository: Pick<ProvenanceRepository, 'listEvents'> | undefined,
  worldId: string,
): WorldProvenance {
  const [loaded, setLoaded] = useState<{
    readonly repository: unknown;
    readonly worldId: string;
    readonly value: WorldProvenance;
  } | null>(null);
  useEffect(() => {
    if (!repository) return;
    let live = true;
    const settle = (value: WorldProvenance): void => {
      if (live) setLoaded({ repository, worldId, value });
    };
    void repository.listEvents({ worldId }).then(
      (result) => {
        settle(
          result.ok
            ? {
                status: 'ready',
                events: result.value.events,
                failedCount: result.value.failed.length,
              }
            : { status: 'error' },
        );
      },
      () => {
        settle({ status: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, [repository, worldId]);
  // Another world or repository than the one loaded: loading again.
  return loaded !== null && loaded.repository === repository && loaded.worldId === worldId
    ? loaded.value
    : { status: 'loading' };
}
