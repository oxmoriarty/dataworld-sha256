/**
 * The cloud repositories of one signed-in user (skeleton P16.6; worlds: upload P16.7, read P16.8).
 *
 * NOT wired into the app: the app keeps its local and in-memory repositories until later tasks
 * (P16.7 onward). Callers inject a `CloudClient`, so tests use `src/testing/fakeSupabase.ts` and the
 * real client is passed as `{ from: (t) => sdk.from(t) }`. The owner is bound here; no method takes a
 * user id, and every row read must carry this user's id.
 */
import type { RepositorySet } from '../../services/repositories';
import { createCtx, type CloudRepositoryOptions } from './cloudSupport';
import { createLayoutRepository } from './cloudLayoutRepository';
import { createProvenanceRepository } from './cloudProvenanceRepository';
import { createScenarioRepository } from './cloudScenarioRepository';
import { createReportRepository, createScenarioResultRepository } from './cloudRecordRepositories';
import { createWorldRepository, type CloudWorldRepository } from './cloudWorldRepository';
import { createWorldUploads } from './cloudWorldUploads';
import { createFileOps } from './cloudFileOps';
import { createFailureProbe } from '../../services/sync/failure';
import type { CloudPush, WorldUploads } from '../../services/sync/ports';
import { createBackupStore } from './cloudBackupStore';
import { createSourceFileStore } from './cloudSourceFileStore';
import { createUserFilesCleanup } from './cloudUserFiles';
import {
  createStoredFilesGateway,
  createFilesCtx,
  type CloudFilesOptions,
} from './cloudStoredFiles';
import type { BackupStore, SourceFileStore, UserFilesCleanup } from '../../services/storage/types';
import {
  createStoredFilesChecker,
  type StoredFilesChecker,
} from '../../services/storage/reconciliation';

export type { CloudRepositoryOptions } from './cloudSupport';

export type CloudRepositorySet = RepositorySet & { readonly worlds: CloudWorldRepository };

export function createCloudRepositories(options: CloudRepositoryOptions): CloudRepositorySet {
  const ctx = createCtx(options);
  return {
    worlds: createWorldRepository(ctx),
    scenarios: createScenarioRepository(ctx),
    results: createScenarioResultRepository(ctx),
    reports: createReportRepository(ctx),
    layouts: createLayoutRepository(ctx),
    provenance: createProvenanceRepository(ctx),
  };
}

/** The single steps of a world upload, for the outbox runner (design 5.2). */
export function createCloudUploads(options: CloudRepositoryOptions): WorldUploads {
  return createWorldUploads(createCtx(options));
}

/** What the sync runner pushes through: the repositories and the upload steps. */
export function createCloudPush(options: CloudFilesOptions & CloudRepositoryOptions): CloudPush & {
  readonly repositories: CloudRepositorySet;
} {
  const failures = createFailureProbe();
  const shared = {
    ...options,
    onCloudError: (c: Parameters<NonNullable<CloudRepositoryOptions['onCloudError']>>[0]) => {
      failures.report(c);
      options.onCloudError?.(c);
    },
  };
  const repositories = createCloudRepositories(shared);
  return {
    repositories,
    uploads: createCloudUploads(shared),
    files: createFileOps(shared),
    failures,
    removeStaleUploads: (o) => repositories.worlds.removeStaleUploads(o),
  };
}

export interface CloudFiles {
  /** Optional original CSV retention (P16.11). */
  readonly sourceFiles: SourceFileStore;
  /** Optional cloud backups (P18.5). */
  readonly backups: BackupStore;
  /** "Check stored files" (design 5.11 B). */
  readonly storedFiles: StoredFilesChecker;
  /** Removal of all the user's stored files, for "Delete all my data". */
  readonly userFiles: UserFilesCleanup;
}

/** File storage services of one signed-in user. Needs a Storage client as well as the table client. */
export function createCloudFiles(options: CloudFilesOptions): CloudFiles {
  return {
    sourceFiles: createSourceFileStore(options),
    backups: createBackupStore(options),
    storedFiles: createStoredFilesChecker(createStoredFilesGateway(createFilesCtx(options))),
    userFiles: createUserFilesCleanup(options),
  };
}
