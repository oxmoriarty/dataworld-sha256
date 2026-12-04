/**
 * Builds the cloud repositories and file services for one signed-in user from a Supabase client
 * (design 2.2). The real client is passed as `{ from }` and `storage`, the fakes of `src/testing`
 * fit the same slots. Nothing is created until `forUser` is called, and nothing here touches the
 * network by itself.
 */
import type { Keccak256 } from '../../core/events';
import type { CloudBackend } from '../../services/cloud/CloudBackend';
import { createNoticeSource } from './cloudNoticeSource';
import type { CloudClient } from './cloudClient';
import type { CloudStorage } from './cloudStorage';
import type { CloudErrorClassification } from './classifyCloudError';
import { createCloudFiles, createCloudRepositories, createCloudUploads } from './cloudRepositories';
import { createFileOps } from './cloudFileOps';
import { createFailureProbe } from '../../services/sync/failure';

export interface CloudBackendOptions {
  readonly client: CloudClient;
  readonly storage: CloudStorage;
  readonly keccak256: Keccak256;
  /** `navigator.onLine`, for telling offline from an unavailable project. */
  readonly isOnline?: () => boolean;
  /** Sees the classification of every failed cloud call (capacity, auth, unavailable). */
  readonly onCloudError?: (classification: CloudErrorClassification) => void;
  /** Replaces Web Crypto for file hashing (tests in environments without it on Blobs). */
  readonly sha256?: (data: Blob) => Promise<string>;
  /** Ids for new kept files (tests). Defaults to `crypto.randomUUID`. */
  readonly newId?: () => string;
}

export function createCloudBackend(options: CloudBackendOptions): CloudBackend {
  return {
    forUser(userId, session = {}) {
      // Both the backend-wide hook and this user's hook see every failure.
      const hooks = [options.onCloudError, session.onCloudError].filter((h) => h !== undefined);
      const shared = {
        client: options.client,
        userId,
        ...(options.isOnline ? { isOnline: options.isOnline } : {}),
        ...(hooks.length > 0
          ? {
              onCloudError: (c: CloudErrorClassification) => {
                for (const hook of hooks) hook(c);
              },
            }
          : {}),
      };
      const repositories = createCloudRepositories({ ...shared, keccak256: options.keccak256 });
      // The outbox pushes through its own instances, so the classification it reads is that of
      // its own calls and never of a read the app makes at the same time.
      const failures = createFailureProbe();
      const pushShared = {
        ...shared,
        onCloudError: (c: CloudErrorClassification) => {
          failures.report(c);
          for (const hook of hooks) hook(c);
        },
      };
      const pushRepositories = createCloudRepositories({
        ...pushShared,
        keccak256: options.keccak256,
      });
      const uploads = createCloudUploads({ ...pushShared, keccak256: options.keccak256 });
      const pushFileOptions = {
        ...pushShared,
        storage: options.storage,
        ...(options.sha256 ? { sha256: options.sha256 } : {}),
        ...(options.newId ? { newId: options.newId } : {}),
      };
      const fileOptions = {
        ...shared,
        storage: options.storage,
        ...(options.sha256 ? { sha256: options.sha256 } : {}),
        ...(options.newId ? { newId: options.newId } : {}),
      };
      const files = createCloudFiles(fileOptions);
      return {
        repositories,
        push: {
          repositories: pushRepositories,
          uploads,
          files: createFileOps(pushFileOptions),
          failures,
          removeStaleUploads: (o) => pushRepositories.worlds.removeStaleUploads(o),
        },
        services: {
          worlds: repositories.worlds,
          provenance: repositories.provenance,
          sourceFiles: files.sourceFiles,
          backups: files.backups,
          storedFiles: files.storedFiles,
          userFiles: files.userFiles,
          listAllWorldIds: () => repositories.worlds.listAllWorldIds(),
          notices: createNoticeSource(shared),
        },
      };
    },
  };
}
