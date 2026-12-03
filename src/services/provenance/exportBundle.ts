/**
 * Verification bundle export (R-10.3, design 10.7). A bundle names the chain, contract and
 * submitter the event was anchored with, and the format requires them. A record that has no
 * transaction has none of these, and they are never invented: export is unavailable for it, with a
 * reason. The bundle is built only from the event's own facts, so it cannot carry a world id, user
 * id, name or email (the format has no field for them).
 */
import type { ProvenanceEvent } from '../../core/model/types';
import { err, ok, type Result } from '../../core/result/result';
import {
  buildVerificationBundle,
  serializeVerificationBundle,
  type BundleTransaction,
} from '../../core/verifier';

export const NO_TRANSACTION_REASON =
  'Not available yet. This record has not been submitted to Base Sepolia, so there is no chain, contract or submitter for a bundle to name.';

export interface BundleFile {
  readonly filename: string;
  readonly text: string;
}

export interface BundleExportError {
  readonly kind: 'no_transaction' | 'invalid';
  readonly message: string;
}

/** The latest transaction decides contract and submitter (the chain is always Base Sepolia); transactions with the same two are listed. */
export function exportVerificationBundle(
  event: ProvenanceEvent,
): Result<BundleFile, BundleExportError> {
  let latest: ProvenanceEvent['transactions'][number] | undefined;
  for (const t of event.transactions) {
    if (latest === undefined || t.submittedAt >= latest.submittedAt) latest = t;
  }
  if (latest === undefined) {
    return err({ kind: 'no_transaction', message: NO_TRANSACTION_REASON });
  }
  const anchor = latest;
  const transactions: BundleTransaction[] = event.transactions
    .filter((t) => t.contract === anchor.contract && t.submitter === anchor.submitter)
    .map((t) =>
      t.blockNumber === undefined
        ? { txHash: t.txHash }
        : { txHash: t.txHash, blockNumber: t.blockNumber },
    );
  const bundle = buildVerificationBundle({
    eventType: event.type,
    canonicalJson: event.canonicalJson,
    salt: event.salt,
    eventHash: event.eventHash,
    chainId: anchor.chainId,
    contract: anchor.contract,
    submitter: anchor.submitter,
    transactions,
  });
  if (!bundle.ok) {
    return err({ kind: 'invalid', message: 'This record cannot be exported as a bundle.' });
  }
  return ok({
    filename: `dataworld-bundle-${event.eventHash.slice(2, 14)}.json`,
    text: serializeVerificationBundle(bundle.value),
  });
}
