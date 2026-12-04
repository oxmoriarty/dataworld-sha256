/**
 * On-chain verification of the user's own record (design 10.6, R-10.1, R-10.2). The anchor's
 * submitter, contract and chain come from the record's stored transaction facts, never from the
 * connected wallet. The check itself is `verifyEvent` (recompute, read `getAnchor`, compare).
 *
 * A result that came from an on-chain read (`match`, `not_found`) is saved as a
 * `verification_checks` row through the repository. A result without a chain read (a changed
 * record, a failed RPC, a different contract) has no block to record and is shown, not stored.
 * The status "verified" is derived from stored checks only (`core/events/status`).
 */
import type { VerifyEventInput, VerifyResult } from '../../core/events';
import type { ProvenanceEvent, VerificationCheck } from '../../core/model/types';
import type { ProvenanceRepository } from '../repositories';

export const NO_TRANSACTION_TO_VERIFY =
  'There is nothing to check yet. This record has no transaction, so no submitter address is known. Submit it first, or use "Find an existing anchor".';

export interface VerifyOwnDeps {
  readonly verify: (input: VerifyEventInput) => Promise<VerifyResult>;
  readonly repository: Pick<ProvenanceRepository, 'addVerification'>;
  /** Integer unix seconds. */
  readonly now: () => number;
  readonly newId: () => string;
}

export interface VerificationTarget {
  readonly submitter: string;
  readonly contract: string;
  readonly chainId: number;
}

/** A transaction that was received by the chain is preferred; among equals the latest one. */
export function verificationTarget(
  event: Pick<ProvenanceEvent, 'transactions'>,
): VerificationTarget | null {
  const rank = (r: string): number => (r === 'success' ? 3 : r === 'pending' ? 2 : 1);
  let best: ProvenanceEvent['transactions'][number] | undefined;
  for (const t of event.transactions) {
    if (
      best === undefined ||
      rank(t.receipt) > rank(best.receipt) ||
      (rank(t.receipt) === rank(best.receipt) && t.submittedAt >= best.submittedAt)
    ) {
      best = t;
    }
  }
  return best === undefined
    ? null
    : { submitter: best.submitter, contract: best.contract, chainId: best.chainId };
}

export type OwnVerification =
  | { readonly kind: 'unavailable'; readonly message: string }
  | {
      readonly kind: 'done';
      readonly result: VerifyResult;
      /** The saved check, or null when the result has no chain read or saving failed. */
      readonly check: VerificationCheck | null;
      readonly saveFailed: boolean;
    };

export async function verifyOwnEvent(
  deps: VerifyOwnDeps,
  event: ProvenanceEvent,
): Promise<OwnVerification> {
  const target = verificationTarget(event);
  if (target === null) return { kind: 'unavailable', message: NO_TRANSACTION_TO_VERIFY };
  const result = await deps.verify({
    canonicalJson: event.canonicalJson,
    salt: event.salt,
    eventHash: event.eventHash,
    eventType: event.type,
    submitter: target.submitter,
    chainId: target.chainId,
    contract: target.contract,
  });
  if (result.result !== 'match' && result.result !== 'not_found') {
    return { kind: 'done', result, check: null, saveFailed: false };
  }
  const check: VerificationCheck = {
    id: deps.newId(),
    checkedAt: deps.now(),
    chainId: 84532,
    contract: result.contract as VerificationCheck['contract'],
    submitter: result.submitter as VerificationCheck['submitter'],
    blockNumber: result.blockNumber,
    result: result.result,
    ...(result.result === 'match' ? { onchainTimestamp: result.onchainTimestamp } : {}),
  };
  const saved = await deps.repository.addVerification(event.id, check);
  return saved.ok
    ? { kind: 'done', result, check: saved.value, saveFailed: false }
    : { kind: 'done', result, check: null, saveFailed: true };
}
