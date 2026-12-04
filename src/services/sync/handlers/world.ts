/**
 * Push handlers of the `world.*` operations (design 5.2). Each reuses an idempotent cloud
 * operation, so running one twice leaves the same cloud state as running it once.
 */
import type { WorldMetadataPatch, WorldSummary } from '../../../core/model/types';
import type { OperationPayloads } from '../operations';
import { DONE, outcomeOf, outcomeOfError, type PushOutcome } from '../outcome';
import type { PushContext } from './context';

export async function pushWorldCreate(
  { cloud }: PushContext,
  p: OperationPayloads['world.create'],
): Promise<PushOutcome> {
  return outcomeOf(await cloud.uploads.begin(p.world));
}

async function pushChunk(
  { cloud, local }: PushContext,
  p: OperationPayloads['world.upload_entities'],
  table: 'entities' | 'relationships',
): Promise<PushOutcome> {
  const rows =
    table === 'entities'
      ? await local.readEntityChunk(p.worldId, p.index, p.size)
      : await local.readRelationshipChunk(p.worldId, p.index, p.size);
  // The local copy is the source of the rows. If it no longer holds them, nothing can be sent.
  if (rows.length !== p.count) return { status: 'failed', reason: 'local_data_missing' };
  return outcomeOf(
    table === 'entities'
      ? await cloud.uploads.uploadEntities(p.worldId, rows as never)
      : await cloud.uploads.uploadRelationships(p.worldId, rows as never),
  );
}

export const pushUploadEntities = (
  ctx: PushContext,
  p: OperationPayloads['world.upload_entities'],
): Promise<PushOutcome> => pushChunk(ctx, p, 'entities');

export const pushUploadRelationships = (
  ctx: PushContext,
  p: OperationPayloads['world.upload_relationships'],
): Promise<PushOutcome> => pushChunk(ctx, p, 'relationships');

export async function pushWorldComplete(
  { cloud, local }: PushContext,
  p: OperationPayloads['world.complete'],
): Promise<PushOutcome> {
  const done = await cloud.uploads.complete(p.worldId, p);
  if (!done.ok) {
    return done.error.kind === 'not_found'
      ? { status: 'deleted_in_cloud' }
      : outcomeOfError(done.error);
  }
  await local.markWorldUploaded(p.worldId);
  return DONE;
}

/** True when the cloud summary already holds every field the patch sets. */
function patchApplied(summary: WorldSummary, patch: WorldMetadataPatch): boolean {
  if (patch.name !== undefined && summary.name !== patch.name) return false;
  if (patch.description !== undefined && (summary.description ?? null) !== patch.description) {
    return false;
  }
  if (patch.flowTypes !== undefined) {
    const have = summary.flowTypes;
    if (have.length !== patch.flowTypes.length || have.some((t, i) => t !== patch.flowTypes?.[i])) {
      return false;
    }
  }
  return true;
}

export async function pushWorldUpdateMeta(
  { cloud, local, op }: PushContext,
  p: OperationPayloads['world.update_meta'],
): Promise<PushOutcome> {
  const base = op.baseRevision;
  if (base === undefined) return { status: 'failed', reason: 'bad_payload' };
  const result = await cloud.repositories.worlds.updateWorldMetadata(p.worldId, p.patch, base);
  if (result.ok) {
    await local.applyWorldSummary(result.value);
    return DONE;
  }
  const error = result.error;
  if (error.kind === 'not_found') return { status: 'deleted_in_cloud' };
  if (error.kind === 'conflict' && error.reason === 'revision_mismatch') {
    // The same update may have been applied already (a replay, or a lost response). Then the
    // cloud is one or more revisions ahead and holds every field the patch sets.
    const listed = await cloud.repositories.worlds.listWorlds();
    if (!listed.ok) return outcomeOfError(listed.error);
    const current = listed.value.find((w) => w.id === p.worldId);
    if (!current) return { status: 'deleted_in_cloud' };
    if (current.revision > base && patchApplied(current, p.patch)) {
      await local.applyWorldSummary(current);
      return DONE;
    }
    // Another device changed the world since this one saw it: the user chooses (design 5.4).
    return { status: 'conflict', reason: 'revision_mismatch' };
  }
  return outcomeOfError(error);
}

export async function pushWorldDelete(
  { cloud }: PushContext,
  p: OperationPayloads['world.delete'],
): Promise<PushOutcome> {
  const result = await cloud.repositories.worlds.deleteWorld(p.worldId);
  if (result.ok || result.error.kind === 'not_found') return DONE;
  return outcomeOfError(result.error);
}
