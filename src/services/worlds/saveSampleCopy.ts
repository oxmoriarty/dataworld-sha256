/**
 * "Save a copy of the sample to my account" (R-2.7 AC8, R-1.3 AC3). The copy is a new world with
 * a new id, the same entities and relationships (so the same dataset hash), the same name and
 * description, `isSynthetic` kept true, and the source label "Sample copy". It is written to the
 * cloud repository only; the session sample stays as it was. Only a synthetic sample can be copied
 * this way, so the call cannot be used to move an arbitrary world.
 */
import type { NewWorld, World } from '../../core/model/types';
import { err, validation, type Result } from '../../core/result';
import type { WorldRepository } from '../repositories';
import { isSessionOnlyWorld } from './sessionOverlay';

export const SAMPLE_COPY_SOURCE_LABEL = 'Sample copy';

export interface SaveSampleCopyDeps {
  /** Where the sample is read from (the app's overlay, or the session repository). */
  readonly source: Pick<WorldRepository, 'getWorld'>;
  /** The cloud repository the copy is written to. */
  readonly cloud: Pick<WorldRepository, 'createWorld'>;
  readonly newId?: () => string;
}

export async function saveSampleCopy(
  deps: SaveSampleCopyDeps,
  sampleId: string,
): Promise<Result<World>> {
  const sample = await deps.source.getWorld(sampleId);
  if (!sample.ok) return sample;
  if (!isSessionOnlyWorld(sample.value)) {
    return err(validation([{ field: 'world', issue: 'not_the_sample' }]));
  }
  const w = sample.value;
  const copy: NewWorld = {
    id: (deps.newId ?? (() => crypto.randomUUID()))(),
    name: w.name,
    ...(w.description === undefined ? {} : { description: w.description }),
    sourceLabel: SAMPLE_COPY_SOURCE_LABEL,
    isSynthetic: true,
    schemaVersion: 1,
    flowTypes: w.flowTypes,
    entities: w.entities,
    relationships: w.relationships,
  };
  return deps.cloud.createWorld(copy);
}
