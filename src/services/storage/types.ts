/**
 * Types of the file storage services (design 4.4, 5.11; R-15.3 to R-15.5). Nothing here knows
 * about Supabase: `adapters/cloud` implements these interfaces, and the UI and the reconciliation
 * routine use them.
 */
import type { AppError, Result } from '../../core/result';

export const MAX_SOURCE_FILE_BYTES = 10 * 1024 * 1024;

/** `source_csv` lives in the `source-csv` bucket, `backup` in the `backups` bucket. */
export type StoredFileKind = 'source_csv' | 'backup';
export type SourceRole = 'entities' | 'relationships' | 'edge_list';
export type UploadState = 'reserved' | 'uploaded';

/** A metadata row of `source_files` or `world_backups`. */
export interface StoredFile {
  readonly kind: StoredFileKind;
  readonly id: string;
  readonly worldId: string | null;
  /** Only for `source_csv`. */
  readonly role?: SourceRole;
  /** The original file name (`source_csv`) or the world name (`backup`). */
  readonly name: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly storagePath: string;
  readonly uploadState: UploadState;
  /** Server time, milliseconds since the epoch. */
  readonly createdAt: number;
}

/** What the app needs to say about a failed storage call, without any server text. */
export interface FileFailure {
  readonly error: AppError;
  /** The platform reported it is full (design 5.10). The caller shows the capacity message. */
  readonly capacity: boolean;
  /** Set with `capacity`: whether the platform is out of space or under another restriction. */
  readonly capacityKind?: 'space' | 'service';
  /** The file or request is larger than a platform or bucket limit. */
  readonly tooLarge: boolean;
}

export interface SourceFileInput {
  readonly role: SourceRole;
  readonly name: string;
  readonly file: Blob;
}

export type RetainResult =
  /** Uploaded and marked uploaded. */
  | { readonly status: 'stored'; readonly name: string; readonly file: StoredFile }
  /** The same content is already kept for this world (same SHA-256). Nothing was sent. */
  | { readonly status: 'duplicate'; readonly name: string }
  /** A row with this content is still `reserved` (another upload, or one that failed earlier). */
  | { readonly status: 'in_progress'; readonly name: string }
  /** The object was uploaded but could not be marked uploaded. "Check stored files" completes it. */
  | { readonly status: 'unmarked'; readonly name: string; readonly failure: FileFailure }
  /** Nothing is kept. `cleaned` says whether the reserved row was removed again. */
  | {
      readonly status: 'failed';
      readonly name: string;
      readonly failure: FileFailure;
      readonly cleaned: boolean;
    };

export interface WorldFilesRemoval {
  /** Objects confirmed gone. */
  readonly removed: number;
  /** Paths whose removal failed. They stay in Storage until "Check stored files". */
  readonly orphans: readonly string[];
  /** The folder could not be listed, so objects without a row may remain. */
  readonly listingFailed: boolean;
  /** At least one failure was a capacity answer, so the administrator has to act. */
  readonly capacity: boolean;
  /** Set with `capacity`: `space` if any refusal was for space, else `service`. */
  readonly capacityKind?: 'space' | 'service';
}

/** Original CSV retention for the signed-in user (design 4.4). Never throws. */
export interface SourceFileStore {
  /** Reserve, upload, mark uploaded, per file. One file failing does not stop the others. */
  retain(worldId: string, files: readonly SourceFileInput[]): Promise<readonly RetainResult[]>;
  list(worldId: string): Promise<Result<readonly StoredFile[]>>;
  /** Authenticated download. The bytes are checked against the recorded SHA-256. */
  download(fileId: string): Promise<Result<{ readonly name: string; readonly file: Blob }>>;
  /** Removes the object, then the row. The row stays if the object cannot be removed. */
  remove(fileId: string): Promise<Result<void, FileFailure>>;
  /** Removes every object of the world (design 5.11 C). Call before deleting the world. */
  removeWorldFiles(worldId: string): Promise<Result<WorldFilesRemoval>>;
}

/**
 * The largest backup file the `backups` bucket accepts: 50,000,000 bytes, which is within the
 * 50 MB platform maximum under either reading of "MB" (design 4.4). Larger files are refused for
 * cloud save and stay downloadable.
 */
export const MAX_CLOUD_BACKUP_BYTES = 50_000_000;

export interface BackupSaveInput {
  /** The world the backup was made from, or null when it is not in the account. */
  readonly worldId: string | null;
  /** The world's name at the time of the backup (1 to 120 characters). */
  readonly worldName: string;
  /** The file exactly as it is downloaded: plain JSON, or gzip when `gzip` is true. */
  readonly bytes: Uint8Array;
  readonly gzip: boolean;
}

export type BackupSaveResult =
  /** Reserved, uploaded and marked uploaded. */
  | { readonly status: 'stored'; readonly file: StoredFile }
  /** Larger than the bucket maximum. Nothing was reserved or sent. */
  | { readonly status: 'too_large'; readonly sizeBytes: number; readonly maxBytes: number }
  /** The object was uploaded but could not be marked uploaded. "Check stored files" completes it. */
  | { readonly status: 'unmarked'; readonly failure: FileFailure }
  /** Nothing is kept. `cleaned` says whether the reserved row was removed again. */
  | { readonly status: 'failed'; readonly failure: FileFailure; readonly cleaned: boolean };

/** Optional cloud backups of the signed-in user (design 4.4, R-18.5). Never throws. */
export interface BackupStore {
  /** Reserve the row, upload the object, mark it uploaded; delete the reserved row if the upload fails. */
  save(input: BackupSaveInput): Promise<BackupSaveResult>;
  /** The user's uploaded backups, oldest first. There is no count limit. */
  list(): Promise<Result<readonly StoredFile[]>>;
  /** Authenticated download. The bytes are checked against the recorded size and SHA-256. */
  download(
    id: string,
  ): Promise<
    Result<{ readonly file: StoredFile; readonly bytes: Uint8Array; readonly gzip: boolean }>
  >;
  /** Removes the object, then the row. The row stays if the object cannot be removed. */
  remove(id: string): Promise<Result<void, FileFailure>>;
}

export interface StoredObject {
  readonly path: string;
  /** Milliseconds since the epoch, or null when the listing gave no readable time. */
  readonly createdAt: number | null;
}

export interface ObjectListing {
  readonly objects: readonly StoredObject[];
  /** Entries the guard refused (not a plain path inside the own folder). They are never acted on. */
  readonly ignored: number;
}

/** The reads and single writes the reconciliation routine is built from. Own user only. */
export interface StoredFilesGateway {
  listRows(kind: StoredFileKind): Promise<Result<readonly StoredFile[]>>;
  /** Pages through the user's own folder, descending into sub-folders. */
  listObjects(kind: StoredFileKind): Promise<Result<ObjectListing>>;
  findRowByPath(kind: StoredFileKind, path: string): Promise<Result<StoredFile | null>>;
  findRowById(kind: StoredFileKind, id: string): Promise<Result<StoredFile | null>>;
  objectExists(kind: StoredFileKind, path: string): Promise<Result<boolean>>;
  /** Deletes the row only while it is still in `state`. False when it was not. */
  deleteRow(kind: StoredFileKind, id: string, state: UploadState): Promise<Result<boolean>>;
  markUploaded(kind: StoredFileKind, id: string): Promise<Result<boolean>>;
  /** Removes one object through the Storage API and confirms it is gone. */
  removeObject(kind: StoredFileKind, path: string): Promise<Result<boolean>>;
}

export interface AllObjectsRemoval {
  /** Objects confirmed gone, in both buckets. */
  readonly removed: number;
  /** Paths whose removal failed. They stay in Storage until "Check stored files". */
  readonly orphans: readonly string[];
  /** A folder could not be listed, so objects without a row may remain. */
  readonly listingFailed: boolean;
  /** At least one failure was a capacity answer, so the administrator has to act. */
  readonly capacity: boolean;
  /** Set with `capacity`: `space` if any refusal was for space, else `service`. */
  readonly capacityKind?: 'space' | 'service';
}

export interface BackupRowsRemoval {
  readonly removed: number;
  /** Rows that could not be deleted (or whose delete matched nothing). */
  readonly failed: number;
}

/**
 * Whole-account clean-up of the user's own stored files, for "Delete all my data" (design 5.11,
 * 12.9). Own user only. It never touches the authentication account.
 */
export interface UserFilesCleanup {
  /** Removes every object under the user's own folder in both buckets, through the Storage API. */
  removeAllObjects(): Promise<Result<AllObjectsRemoval>>;
  /** Deletes the user's `world_backups` rows (they are not removed with a world). */
  removeBackupRows(): Promise<Result<BackupRowsRemoval>>;
}
