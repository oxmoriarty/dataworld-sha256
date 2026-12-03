/**
 * Row mapper for `source_files` and `world_backups` (design 4.5, R-19.3 AC3). A row that fails a
 * check is a `DataIntegrityError`, never a partly trusted value. The path is re-derived from the
 * ids and compared with the stored one, so a row whose `storage_path` points anywhere else
 * (another user's folder, another world) is refused here and never reaches a Storage call.
 */
import type { SourceRole, StoredFile, StoredFileKind } from '../../services/storage/types';
import { column, int, isRecord, oneOf, str, timestampToMs, uuid, type Rec } from './rowCodec';
import { readSink, type RowTable } from './rowErrors';

export const TABLE_OF_KIND: Record<StoredFileKind, 'source_files' | 'world_backups'> = {
  source_csv: 'source_files',
  backup: 'world_backups',
};

const SHA256 = /^[0-9a-f]{64}$/;
const ROLES: readonly SourceRole[] = ['entities', 'relationships', 'edge_list'];

/** The columns requested from the two tables. */
export const FILE_COLUMNS =
  'id,world_id,user_id,role,original_name,size_bytes,sha256,storage_path,upload_state,created_at';
export const BACKUP_COLUMNS =
  'id,world_id,user_id,world_name,size_bytes,sha256,storage_path,upload_state,created_at';

export function storedFileFromRow(
  kind: StoredFileKind,
  row: unknown,
  opts: { readonly userId: string },
): StoredFile {
  const table: RowTable = TABLE_OF_KIND[kind];
  const s = readSink(table);
  if (!isRecord(row)) return s.fail('row', 'wrong_type');
  const r: Rec = row;
  const id = uuid(s, 'id', column(s, r, 'id'));
  const owner = uuid(s, 'user_id', column(s, r, 'user_id'));
  if (owner !== opts.userId) return s.fail('user_id', 'mismatch');
  const sizeBytes = int(
    s,
    'size_bytes',
    column(s, r, 'size_bytes'),
    1,
    kind === 'backup' ? 50000000 : 10485760,
  );
  const sha = str(s, 'sha256', column(s, r, 'sha256'), 64, 64);
  if (!SHA256.test(sha)) return s.fail('sha256', 'bad_format');
  const uploadState = oneOf(s, 'upload_state', column(s, r, 'upload_state'), [
    'reserved',
    'uploaded',
  ] as const);
  const createdAt = timestampToMs(s, 'created_at', column(s, r, 'created_at'));
  const storagePath = str(s, 'storage_path', column(s, r, 'storage_path'), 1, 400);

  if (kind === 'source_csv') {
    const worldId = uuid(s, 'world_id', column(s, r, 'world_id'));
    if (storagePath !== `${owner}/${worldId}/${id}.csv`) return s.fail('storage_path', 'mismatch');
    return {
      kind,
      id,
      worldId,
      role: oneOf(s, 'role', column(s, r, 'role'), ROLES),
      name: str(s, 'original_name', column(s, r, 'original_name'), 1, 255),
      sizeBytes,
      sha256: sha,
      storagePath,
      uploadState,
      createdAt,
    };
  }
  const rawWorld = column(s, r, 'world_id');
  const worldId = rawWorld === null ? null : uuid(s, 'world_id', rawWorld);
  if (
    storagePath !== `${owner}/${id}.dataworld.json` &&
    storagePath !== `${owner}/${id}.dataworld.json.gz`
  ) {
    return s.fail('storage_path', 'mismatch');
  }
  return {
    kind,
    id,
    worldId,
    name: str(s, 'world_name', column(s, r, 'world_name'), 1, 120),
    sizeBytes,
    sha256: sha,
    storagePath,
    uploadState,
    createdAt,
  };
}
