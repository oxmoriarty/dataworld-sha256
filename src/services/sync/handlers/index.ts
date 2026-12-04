/**
 * The push handler of every kind that has one. `pushOperation` is what the runner calls.
 */
import type { OperationKind, OperationPayloads, OutboxOperation } from '../operations';
import type { PushOutcome } from '../outcome';
import type { PushContext } from './context';
import {
  pushBackupDelete,
  pushBackupMark,
  pushBackupReserve,
  pushFileDelete,
  pushFileMark,
  pushFileReserve,
} from './files';
import { pushLayoutApply, pushLayoutReset, pushLayoutRestore } from './layout';
import {
  pushEventDelete,
  pushEventInsert,
  pushReportDelete,
  pushReportInsert,
  pushResultInsert,
  pushScenarioDelete,
  pushScenarioUpsert,
  pushTxInsert,
  pushTxReceipt,
  pushVerificationInsert,
} from './records';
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
  'layout.apply': pushLayoutApply,
  'layout.reset': pushLayoutReset,
  'layout.restore_previous': pushLayoutRestore,
  'scenario.upsert': pushScenarioUpsert,
  'scenario.delete': pushScenarioDelete,
  'result.insert': pushResultInsert,
  'report.insert': pushReportInsert,
  'report.delete': pushReportDelete,
  'event.insert': pushEventInsert,
  'event.delete': pushEventDelete,
  'tx.insert': pushTxInsert,
  'tx.update_receipt': pushTxReceipt,
  'verification.insert': pushVerificationInsert,
  'file.reserve': pushFileReserve,
  'file.mark_uploaded': pushFileMark,
  'file.delete': pushFileDelete,
  'backup.reserve': pushBackupReserve,
  'backup.mark_uploaded': pushBackupMark,
  'backup.delete': pushBackupDelete,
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
