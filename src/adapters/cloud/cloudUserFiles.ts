/**
 * Removing all of the signed-in user's stored files (design 5.11, 12.9; R-19.6 AC2).
 *
 * Objects are removed through the Storage API only, never with SQL, and only under the user's own
 * folder: every path comes from `listOwnObjects` and passes `assertOwnPath` in `removeOwnObject`.
 * A removal that fails is listed as an orphan and the run goes on, so one refusal does not leave
 * the rest. Nothing here touches the authentication account.
 */
import { ok, type Result } from '../../core/result';
import type {
  AllObjectsRemoval,
  BackupRowsRemoval,
  StoredFileKind,
  UserFilesCleanup,
} from '../../services/storage/types';
import type { CapacityKind } from './capacitySignals';
import {
  createFilesCtx,
  deleteOwnRow,
  listOwnObjects,
  removeOwnObject,
  selectOwnRows,
  type CloudFilesOptions,
} from './cloudStoredFiles';

const KINDS: readonly StoredFileKind[] = ['source_csv', 'backup'];

export function createUserFilesCleanup(options: CloudFilesOptions): UserFilesCleanup {
  const base = createFilesCtx(options);
  // The kind of the strongest capacity answer seen: `space` outranks `service`.
  const seen: { kind: CapacityKind | undefined } = { kind: undefined };
  const currentKind = (): CapacityKind | undefined => seen.kind;
  const ctx = {
    ...base,
    onCloudError: (c: Parameters<NonNullable<typeof base.onCloudError>>[0]) => {
      if (c.class === 'capacity') {
        seen.kind = seen.kind === 'space' ? 'space' : (c.capacityKind ?? 'service');
      }
      base.onCloudError?.(c);
    },
  };

  return {
    async removeAllObjects(): Promise<Result<AllObjectsRemoval>> {
      seen.kind = undefined;
      let removed = 0;
      let listingFailed = false;
      const orphans: string[] = [];
      for (const kind of KINDS) {
        const listed = await listOwnObjects(ctx, kind);
        if (!listed.ok) {
          listingFailed = true;
          continue;
        }
        for (const object of listed.value.objects) {
          const r = await removeOwnObject(ctx, kind, object.path);
          if (r.ok && r.value) removed += 1;
          else orphans.push(object.path);
        }
      }
      const capacityKind = currentKind();
      return ok({
        removed,
        orphans,
        listingFailed,
        capacity: capacityKind !== undefined,
        ...(capacityKind === undefined ? {} : { capacityKind }),
      });
    },

    async removeBackupRows(): Promise<Result<BackupRowsRemoval>> {
      const rows = await selectOwnRows(ctx, 'backup', (q) => q);
      if (!rows.ok) return rows;
      let removed = 0;
      let failed = 0;
      for (const row of rows.value) {
        const r = await deleteOwnRow(ctx, 'backup', row.id, null);
        if (r.ok && r.value) removed += 1;
        else failed += 1;
      }
      return ok({ removed, failed });
    },
  };
}
