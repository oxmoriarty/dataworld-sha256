/**
 * A verification bundle from one event of a backup (R-18.2 AC2). It uses only what the file holds
 * for that event: no world, no repository, no stored state. The result is the same file as
 * "Export verification bundle" on the record.
 */
import type { ProvenanceEvent } from '../../core/model/types';
import type { BackupEvent } from '../../core/backup';
import type { Result } from '../../core/result';
import {
  exportVerificationBundle,
  type BundleExportError,
  type BundleFile,
} from '../provenance/exportBundle';

export function bundleFromBackupEvent(event: BackupEvent): Result<BundleFile, BundleExportError> {
  const asEvent: ProvenanceEvent = {
    id: event.id,
    type: event.eventType,
    worldId: null,
    ...(event.entityKey === undefined ? {} : { entityKey: event.entityKey }),
    schemaVersion: event.schemaVersion,
    canonicalJson: event.canonicalJson,
    salt: event.salt,
    eventHash: event.eventHash,
    createdAt: event.createdAt,
    transactions: event.transactions,
    verifications: event.verifications,
  };
  return exportVerificationBundle(asEvent);
}
