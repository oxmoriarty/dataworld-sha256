/**
 * "Export all my provenance records" (R-18.2 AC4). The requirements name no container for it, so
 * no new file format is introduced: every record that has a transaction becomes one ordinary
 * verification bundle (design 10.7), the same file as "Export verification bundle" on the record.
 * A record with no transaction cannot name a chain, contract or submitter, so it has no bundle and
 * is counted separately. Records the repository could not read are never included.
 */
import { ok, type Result } from '../../core/result';
import type { ProvenanceRepository } from '../repositories';
import { exportVerificationBundle, type BundleFile } from '../provenance/exportBundle';
import type { LeftOutRecord } from './collectWorld';

export interface AllProvenanceExport {
  readonly files: readonly BundleFile[];
  /** Records with no transaction yet: no bundle can be made. */
  readonly withoutTransaction: number;
  readonly leftOut: readonly LeftOutRecord[];
  readonly total: number;
}

export async function collectAllProvenance(
  repository: ProvenanceRepository,
): Promise<Result<AllProvenanceExport>> {
  const list = await repository.listEvents();
  if (!list.ok) return list;
  const files: BundleFile[] = [];
  let withoutTransaction = 0;
  for (const event of list.value.events) {
    const bundle = exportVerificationBundle(event);
    if (bundle.ok) files.push(bundle.value);
    else withoutTransaction += 1;
  }
  return ok({
    files,
    withoutTransaction,
    leftOut: list.value.failed.map((f) => ({
      kind: 'provenance_event' as const,
      id: f.id,
      reason: f.reason,
    })),
    total: list.value.events.length,
  });
}
