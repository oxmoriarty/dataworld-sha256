/**
 * Object paths and the own-folder guard (design 4.4, 5.11, R-15.2 AC1, R-15.5 AC4).
 *
 * Every Storage path the app uses is built here, and `assertOwnPath` is the only gate: a path that
 * does not start with `<ownUserId>/` is refused before any request is made. The Storage policies
 * enforce the same rule on the server (migration 0006); this guard stops a bug or a hostile listing
 * entry from ever naming a foreign object. Only unreserved path characters are accepted, which is
 * stricter than the policies and means `..`, backslashes, encoded separators and control
 * characters cannot appear. Every object the policies let a client create already has that form,
 * because its path must equal the `storage_path` of a row that the table CHECK constrains.
 */

export const SOURCE_BUCKET = 'source-csv';
export const BACKUP_BUCKET = 'backups';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;

/** A path or folder outside the signed-in user's own folder (or not a plain object path). */
export class ForeignPathError extends Error {
  constructor() {
    super('That storage path is not inside your own folder.');
    this.name = 'ForeignPathError';
  }
}

function assertUser(userId: string): void {
  if (!UUID.test(userId)) throw new ForeignPathError();
}

function assertSegments(segments: readonly string[]): void {
  for (const s of segments) {
    if (!SEGMENT.test(s) || s === '.' || s === '..' || s.includes('..'))
      throw new ForeignPathError();
  }
}

/**
 * Returns `path` when it names something inside `<userId>/`, and throws `ForeignPathError`
 * otherwise. The folder itself, a path ending in `/`, empty segments and dot segments are refused.
 */
export function assertOwnPath(userId: string, path: string): string {
  assertUser(userId);
  const prefix = `${userId}/`;
  if (typeof path !== 'string' || !path.startsWith(prefix)) throw new ForeignPathError();
  assertSegments(path.slice(prefix.length).split('/'));
  return path;
}

/** `<userId>` or `<userId>/<a>/<b>`: a folder to list. Never anything outside the own folder. */
export function ownFolder(userId: string, ...segments: readonly string[]): string {
  assertUser(userId);
  assertSegments(segments);
  return [userId, ...segments].join('/');
}

function assertId(id: string): void {
  if (!UUID.test(id)) throw new ForeignPathError();
}

/** `<user_id>/<world_id>/<file_id>.csv` (source-csv). */
export function sourceCsvPath(userId: string, worldId: string, fileId: string): string {
  assertUser(userId);
  assertId(worldId);
  assertId(fileId);
  return assertOwnPath(userId, `${userId}/${worldId}/${fileId}.csv`);
}

/** `<user_id>/<backup_id>.dataworld.json` or `.json.gz` (backups). */
export function backupPath(userId: string, backupId: string, gzip: boolean): string {
  assertUser(userId);
  assertId(backupId);
  return assertOwnPath(userId, `${userId}/${backupId}.dataworld.json${gzip ? '.gz' : ''}`);
}

/** The folder a path lives in (`<user>/<world>` for a source file), for listing it again. */
export function parentFolder(userId: string, path: string): string {
  assertOwnPath(userId, path);
  const cut = path.lastIndexOf('/');
  return path.slice(0, cut);
}
