import type { World } from '../../core/model/types';
import { SAMPLE_SOURCE_LABEL } from '../../services/importer/loadSample';
import type { WorldLocation } from '../../state';

/** Where a freshly created world lives until cloud and local-draft sources exist. */
export function locationOfNewWorld(world: World): WorldLocation {
  return world.isSynthetic && world.sourceLabel === SAMPLE_SOURCE_LABEL ? 'sample' : 'session';
}
