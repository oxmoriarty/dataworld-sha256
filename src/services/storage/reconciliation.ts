/**
 * "Check stored files" (design 5.11 B, R-15.5 AC3 to AC5). On demand only: no schedule, no function,
 * no privileged key. It reads the signed-in user's own metadata rows and the objects under the
 * user's own folder, classifies the differences, and changes nothing until the caller passes the
 * findings it was told to clean up together with `confirmed: true`.
 *
 * Classification (the grace period protects another device's upload that is still in flight):
 * - `reserved_without_object`: a `reserved` row older than the grace period, no object, and no
 *   pending operation on this device for it. Cleanup deletes the row.
 * - `reserved_with_object`: a `reserved` row older than the grace period whose object exists (the
 *   upload finished but marking it did not). Cleanup marks the row `uploaded`. This case is not
 *   listed in the design text; it is the safe completion of an interrupted upload.
 * - `object_without_row`: an object with no metadata row, older than the grace period. Cleanup
 *   removes it through the Storage API.
 * - `uploaded_missing_object`: a row marked `uploaded` whose object is gone. Report only by
 *   default; cleanup deletes the row. (Re-uploading needs a local copy, which this version keeps
 *   nowhere.)
 *
 * Cleanup re-reads each item right before acting, so a row or object that changed since the check
 * is skipped, and running it twice does nothing the second time. Nothing here throws.
 */
import { err, ok, type Result } from '../../core/result';
import type { StoredFile, StoredFileKind, StoredFilesGateway } from './types';

export const GRACE_PERIOD_MS = 60 * 60 * 1000;

export type FindingKind =
  | 'reserved_without_object'
  | 'reserved_with_object'
  | 'object_without_row'
  | 'uploaded_missing_object';

export type FindingAction = 'delete_row' | 'mark_uploaded' | 'delete_object';

export interface Finding {
  /** Stable within one check, for selecting findings in the UI. */
  readonly id: string;
  readonly kind: FindingKind;
  readonly action: FindingAction;
  readonly store: StoredFileKind;
  readonly path: string;
  /** The metadata row, for the findings that have one. */
  readonly rowId?: string;
  /** The age basis (row or object creation time), milliseconds since the epoch. */
  readonly createdAt: number;
}

export interface CheckReport {
  readonly findings: readonly Finding[];
  readonly rowsChecked: number;
  readonly objectsChecked: number;
  /** Skipped because they are younger than the grace period (or have no readable time). */
  readonly withinGrace: number;
  /** Skipped because this device has an operation for the file. */
  readonly pendingHere: number;
  /** Listing entries the own-folder guard refused. Never acted on. */
  readonly ignored: number;
}

export interface CheckOptions {
  /** Current time in milliseconds (injected so tests control it). */
  readonly now: number;
  readonly graceMs?: number;
  /** Whether this device has an outbox operation for the file. Default: never. A throw counts as yes. */
  readonly hasPendingOperation?: (fileId: string) => boolean | Promise<boolean>;
}

export interface CleanupOptions {
  readonly now: number;
  readonly graceMs?: number;
  /** Must be the literal `true`: the user has confirmed the selected findings. */
  readonly confirmed: boolean;
  readonly onProgress?: (done: number, total: number) => void;
}

export type CleanupStatus = 'done' | 'skipped' | 'failed';
export type CleanupReason =
  | 'already_resolved'
  | 'changed_since_check'
  | 'within_grace'
  | 'not_removed'
  | 'not_confirmed'
  | 'error';

export interface CleanupResult {
  readonly finding: Finding;
  readonly status: CleanupStatus;
  readonly reason?: CleanupReason;
}

interface Outcome {
  readonly status: CleanupStatus;
  readonly reason?: CleanupReason;
}
const out = (status: CleanupStatus, reason?: CleanupReason): Outcome => ({
  status,
  ...(reason ? { reason } : {}),
});

const STORES: readonly StoredFileKind[] = ['source_csv', 'backup'];

export interface StoredFilesChecker {
  check(options: CheckOptions): Promise<Result<CheckReport>>;
  cleanUp(findings: readonly Finding[], options: CleanupOptions): Promise<readonly CleanupResult[]>;
}

export function createStoredFilesChecker(gateway: StoredFilesGateway): StoredFilesChecker {
  async function pending(options: CheckOptions, row: StoredFile): Promise<boolean> {
    if (!options.hasPendingOperation) return false;
    try {
      return await options.hasPendingOperation(row.id);
    } catch {
      return true;
    }
  }

  return {
    async check(options) {
      const grace = options.graceMs ?? GRACE_PERIOD_MS;
      const findings: Finding[] = [];
      let rowsChecked = 0;
      let objectsChecked = 0;
      let withinGrace = 0;
      let pendingHere = 0;
      let ignored = 0;

      for (const store of STORES) {
        const rows = await gateway.listRows(store);
        if (!rows.ok) return err(rows.error);
        const listing = await gateway.listObjects(store);
        if (!listing.ok) return err(listing.error);
        ignored += listing.value.ignored;
        rowsChecked += rows.value.length;
        objectsChecked += listing.value.objects.length;
        const objectAt = new Map(listing.value.objects.map((o) => [o.path, o]));
        const rowAt = new Set(rows.value.map((r) => r.storagePath));

        for (const row of rows.value) {
          const hasObject = objectAt.has(row.storagePath);
          if (row.uploadState === 'uploaded') {
            if (!hasObject) {
              findings.push({
                id: `uploaded_missing_object:${store}:${row.id}`,
                kind: 'uploaded_missing_object',
                action: 'delete_row',
                store,
                path: row.storagePath,
                rowId: row.id,
                createdAt: row.createdAt,
              });
            }
            continue;
          }
          if (options.now - row.createdAt < grace) {
            withinGrace += 1;
            continue;
          }
          if (await pending(options, row)) {
            pendingHere += 1;
            continue;
          }
          findings.push({
            id: `${hasObject ? 'reserved_with_object' : 'reserved_without_object'}:${store}:${row.id}`,
            kind: hasObject ? 'reserved_with_object' : 'reserved_without_object',
            action: hasObject ? 'mark_uploaded' : 'delete_row',
            store,
            path: row.storagePath,
            rowId: row.id,
            createdAt: row.createdAt,
          });
        }

        for (const object of listing.value.objects) {
          if (rowAt.has(object.path)) continue;
          // An unreadable time is treated as "young": never delete what cannot be aged.
          if (object.createdAt === null || options.now - object.createdAt < grace) {
            withinGrace += 1;
            continue;
          }
          findings.push({
            id: `object_without_row:${store}:${object.path}`,
            kind: 'object_without_row',
            action: 'delete_object',
            store,
            path: object.path,
            createdAt: object.createdAt,
          });
        }
      }
      return ok({ findings, rowsChecked, objectsChecked, withinGrace, pendingHere, ignored });
    },

    async cleanUp(findings, options) {
      const grace = options.graceMs ?? GRACE_PERIOD_MS;
      const results: CleanupResult[] = [];
      // Explicit confirmation is part of the call: without it nothing is touched.
      if (!options.confirmed) {
        return findings.map((finding) => ({ finding, status: 'skipped', reason: 'not_confirmed' }));
      }
      const done = (finding: Finding, status: CleanupStatus, reason?: CleanupReason) => {
        results.push({ finding, status, ...(reason ? { reason } : {}) });
        options.onProgress?.(results.length, findings.length);
      };

      for (const f of findings) {
        let outcome: Outcome;
        try {
          outcome = await resolve(f);
        } catch {
          outcome = out('failed', 'error');
        }
        done(f, outcome.status, outcome.reason);
      }
      return results;

      async function resolve(f: Finding): Promise<Outcome> {
        if (f.action === 'delete_object') {
          if (options.now - f.createdAt < grace) return out('skipped', 'within_grace');
          // The row may have been created since the check (an upload on the way).
          const row = await gateway.findRowByPath(f.store, f.path);
          if (!row.ok) return out('failed', 'error');
          if (row.value !== null) return out('skipped', 'changed_since_check');
          const exists = await gateway.objectExists(f.store, f.path);
          if (!exists.ok) return out('failed', 'error');
          if (!exists.value) return out('skipped', 'already_resolved');
          const removed = await gateway.removeObject(f.store, f.path);
          if (!removed.ok) return out('failed', 'error');
          return removed.value ? out('done') : out('failed', 'not_removed');
        }

        const rowId = f.rowId;
        if (rowId === undefined) return out('failed', 'error');
        const row = await gateway.findRowById(f.store, rowId);
        if (!row.ok) return out('failed', 'error');
        if (row.value === null) return out('skipped', 'already_resolved');
        const exists = await gateway.objectExists(f.store, row.value.storagePath);
        if (!exists.ok) return out('failed', 'error');

        if (f.kind === 'uploaded_missing_object') {
          if (row.value.uploadState !== 'uploaded' || exists.value) {
            return out('skipped', 'changed_since_check');
          }
          const gone = await gateway.deleteRow(f.store, rowId, 'uploaded');
          if (!gone.ok) return out('failed', 'error');
          return gone.value ? out('done') : out('skipped', 'changed_since_check');
        }

        // The two `reserved` findings: still reserved, still old enough, object state unchanged.
        if (row.value.uploadState !== 'reserved') return out('skipped', 'already_resolved');
        if (options.now - row.value.createdAt < grace) return out('skipped', 'within_grace');
        if (f.kind === 'reserved_without_object') {
          if (exists.value) return out('skipped', 'changed_since_check');
          const gone = await gateway.deleteRow(f.store, rowId, 'reserved');
          if (!gone.ok) return out('failed', 'error');
          return gone.value ? out('done') : out('skipped', 'changed_since_check');
        }
        if (!exists.value) return out('skipped', 'changed_since_check');
        const marked = await gateway.markUploaded(f.store, rowId);
        if (!marked.ok) return out('failed', 'error');
        return marked.value ? out('done') : out('skipped', 'changed_since_check');
      }
    },
  };
}
