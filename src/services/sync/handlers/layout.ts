/**
 * Push handlers of the layout operations (design 5.9). Each one reads the cloud layout first,
 * skips the write when the cloud already holds the result (so a replay changes nothing and does
 * not bump the revision), and otherwise writes with the compare-and-set rebase of
 * `services/layout/saveLayout`: the moves are applied on top of the current cloud positions by
 * `core/layout` `mergeMoves`, at most three attempts. Nodes the device did not move keep the
 * cloud values. After three stale answers the operation is `failed` with
 * `layout_changed_elsewhere` and its moves stay in the outbox.
 */
import { mergeMoves } from '../../../core/layout';
import { deepEqual } from '../../../core/model/immutable';
import type { StoredLayout } from '../../../core/model/types';
import {
  restorePrevious,
  resetLayout,
  saveMoves,
  type LayoutSaveOutcome,
} from '../../layout/saveLayout';
import type { OperationPayloads } from '../operations';
import { DONE, outcomeOfError, type PushOutcome } from '../outcome';
import { LAYOUT_CHANGED_ELSEWHERE } from '../layoutReason';
import type { PushContext } from './context';

async function settle(ctx: PushContext, worldId: string, layout: StoredLayout): Promise<void> {
  const more = (await ctx.local.outbox.list()).some(
    (o) =>
      o.seq !== ctx.op.seq &&
      o.worldId === worldId &&
      (o.kind === 'layout.apply' ||
        o.kind === 'layout.reset' ||
        o.kind === 'layout.restore_previous'),
  );
  await ctx.local.settleLayout(layout, more);
}

async function finish(
  ctx: PushContext,
  worldId: string,
  outcome: LayoutSaveOutcome,
): Promise<PushOutcome> {
  switch (outcome.kind) {
    case 'saved':
      await settle(ctx, worldId, outcome.layout);
      return DONE;
    case 'changed_elsewhere':
      return { status: 'failed', reason: LAYOUT_CHANGED_ELSEWHERE };
    case 'failed':
      return outcome.error.kind === 'not_found'
        ? { status: 'deleted_in_cloud' }
        : outcomeOfError(outcome.error);
  }
}

async function current(ctx: PushContext, worldId: string) {
  return ctx.cloud.repositories.layouts.getLayout(worldId);
}

export async function pushLayoutApply(
  ctx: PushContext,
  p: OperationPayloads['layout.apply'],
): Promise<PushOutcome> {
  const cur = await current(ctx, p.worldId);
  if (!cur.ok) {
    return cur.error.kind === 'not_found'
      ? { status: 'deleted_in_cloud' }
      : outcomeOfError(cur.error);
  }
  const merged = mergeMoves(cur.value.positions, p.localMoves);
  if (deepEqual(merged, cur.value.positions)) {
    // Already applied (a replay), or the cloud holds these positions already.
    await settle(ctx, p.worldId, cur.value);
    return DONE;
  }
  return finish(
    ctx,
    p.worldId,
    await saveMoves(ctx.cloud.repositories.layouts, p.worldId, p.localMoves, cur.value.revision),
  );
}

export async function pushLayoutReset(
  ctx: PushContext,
  p: OperationPayloads['layout.reset'],
): Promise<PushOutcome> {
  const cur = await current(ctx, p.worldId);
  if (!cur.ok) {
    return cur.error.kind === 'not_found'
      ? { status: 'deleted_in_cloud' }
      : outcomeOfError(cur.error);
  }
  if (Object.keys(cur.value.positions).length === 0) {
    await settle(ctx, p.worldId, cur.value);
    return DONE;
  }
  return finish(
    ctx,
    p.worldId,
    await resetLayout(ctx.cloud.repositories.layouts, p.worldId, cur.value.revision),
  );
}

export async function pushLayoutRestore(
  ctx: PushContext,
  p: OperationPayloads['layout.restore_previous'],
): Promise<PushOutcome> {
  const cur = await current(ctx, p.worldId);
  if (!cur.ok) {
    return cur.error.kind === 'not_found'
      ? { status: 'deleted_in_cloud' }
      : outcomeOfError(cur.error);
  }
  // The restore swaps with the stored previous layout, so repeating it would undo it. The
  // positions the user saw after restoring tell whether it is applied already.
  if (deepEqual(cur.value.positions, p.positions)) {
    await settle(ctx, p.worldId, cur.value);
    return DONE;
  }
  return finish(
    ctx,
    p.worldId,
    await restorePrevious(ctx.cloud.repositories.layouts, p.worldId, cur.value.revision),
  );
}
