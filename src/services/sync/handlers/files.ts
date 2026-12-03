/**
 * Push handlers of the stored-file rows (design 5.2): reserve, mark uploaded, delete. `file.*`
 * act on `source_files`, `backup.*` on `world_backups`. The bytes are not queued: uploading to
 * Storage needs a connection, so a row is marked uploaded only when the object is seen there.
 */
import type { StoredFileKind } from '../../storage/types';
import type { OperationPayloads } from '../operations';
import { DONE, outcomeOf, outcomeOfError, type PushOutcome } from '../outcome';
import type { PushContext } from './context';

const reserve = async (
  { cloud }: PushContext,
  kind: StoredFileKind,
  p: OperationPayloads['file.reserve'] | OperationPayloads['backup.reserve'],
): Promise<PushOutcome> => outcomeOf(await cloud.files.reserve(kind, p));

const mark = async (
  { cloud }: PushContext,
  kind: StoredFileKind,
  id: string,
): Promise<PushOutcome> => {
  const marked = await cloud.files.markUploaded(kind, id);
  if (!marked.ok) return outcomeOfError(marked.error);
  return marked.value ? DONE : { status: 'failed', reason: 'object_missing' };
};

const remove = async (
  { cloud }: PushContext,
  kind: StoredFileKind,
  id: string,
): Promise<PushOutcome> => outcomeOf(await cloud.files.remove(kind, id));

export const pushFileReserve = (c: PushContext, p: OperationPayloads['file.reserve']) =>
  reserve(c, 'source_csv', p);
export const pushFileMark = (c: PushContext, p: OperationPayloads['file.mark_uploaded']) =>
  mark(c, 'source_csv', p.id);
export const pushFileDelete = (c: PushContext, p: OperationPayloads['file.delete']) =>
  remove(c, 'source_csv', p.id);
export const pushBackupReserve = (c: PushContext, p: OperationPayloads['backup.reserve']) =>
  reserve(c, 'backup', p);
export const pushBackupMark = (c: PushContext, p: OperationPayloads['backup.mark_uploaded']) =>
  mark(c, 'backup', p.id);
export const pushBackupDelete = (c: PushContext, p: OperationPayloads['backup.delete']) =>
  remove(c, 'backup', p.id);
