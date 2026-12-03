/**
 * Builds the cloud repositories and file services for one signed-in user from a Supabase client
 * (design 2.2). The real client is passed as `{ from }` and `storage`, the fakes of `src/testing`
 * fit the same slots. Nothing is created until `forUser` is called, and nothing here touches the
 * network by itself.
 */
import type { Keccak256 } from '../../core/events';
import type { CloudBackend } from '../../services/cloud/CloudBackend';
import type { CloudClient } from './cloudClient';
import type { CloudStorage } from './cloudStorage';
import type { CloudErrorClassification } from './classifyCloudError';
import { createCloudFiles, createCloudRepositories } from './cloudRepositories';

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
    forUser(userId) {
      const shared = {
        client: options.client,
        userId,
        ...(options.isOnline ? { isOnline: options.isOnline } : {}),
        ...(options.onCloudError ? { onCloudError: options.onCloudError } : {}),
      };
      const repositories = createCloudRepositories({ ...shared, keccak256: options.keccak256 });
      const files = createCloudFiles({
        ...shared,
        storage: options.storage,
        ...(options.sha256 ? { sha256: options.sha256 } : {}),
        ...(options.newId ? { newId: options.newId } : {}),
      });
      return {
        repositories,
        services: {
          worlds: repositories.worlds,
          sourceFiles: files.sourceFiles,
          storedFiles: files.storedFiles,
        },
      };
    },
  };
}
