import type { World } from '../../core/model/types';
import { SAMPLE_SOURCE_LABEL } from '../../services/importer/loadSample';
import type { WorldLocation } from '../../state';

/**
 * Where a freshly created world lives. A world written to the user's database on this device is a
 * local draft. Without storage it exists only in memory: the bundled sample or this session.
 */
export function locationOfNewWorld(world: World, persistent = false): WorldLocation {
  if (persistent) return 'local-draft';
  return world.isSynthetic && world.sourceLabel === SAMPLE_SOURCE_LABEL ? 'sample' : 'session';
}
