/**
 * The push handler of every kind that has one. `pushOperation` is what the runner calls.
 */
import type { OperationKind, OperationPayloads, OutboxOperation } from '../operations';
import type { PushOutcome } from '../outcome';
import type { PushContext } from './context';
import {
  pushUploadEntities,
  pushUploadRelationships,
  pushWorldComplete,
  pushWorldCreate,
  pushWorldDelete,
  pushWorldUpdateMeta,
} from './world';

type Handler<K extends OperationKind> = (
  ctx: PushContext,
  payload: OperationPayloads[K],
) => Promise<PushOutcome>;

type Handlers = { readonly [K in OperationKind]?: Handler<K> };

const HANDLERS: Handlers = {
  'world.create': pushWorldCreate,
  'world.upload_entities': pushUploadEntities,
  'world.upload_relationships': pushUploadRelationships,
  'world.complete': pushWorldComplete,
  'world.update_meta': pushWorldUpdateMeta,
  'world.delete': pushWorldDelete,
};

/** Kinds that have a push handler. */
export function handledKinds(): readonly OperationKind[] {
  return Object.keys(HANDLERS) as OperationKind[];
}

/** Runs the handler of an operation. A kind without a handler is reported as failed. */
export function pushOperation(ctx: PushContext, op: OutboxOperation): Promise<PushOutcome> {
  const handler = HANDLERS[op.kind] as Handler<OperationKind> | undefined;
  if (!handler) return Promise.resolve({ status: 'failed', reason: 'unsupported_operation' });
  return handler(ctx, op.payload as never);
}
