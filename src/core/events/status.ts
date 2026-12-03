/**
 * Provenance status derivation (design 5.6, R-8.7, R-18.4 AC2). Pure: it reads persisted facts and
 * returns a typed result. It never creates a hash, receipt, block or check result; every value in
 * the output is an object (or a field of an object) that was in the input.
 *
 * Restored facts (R-18.4):
 * - A restored transaction is stored pending (validateAnchorTx rejects any other receipt on a
 *   restored import), so it can only reach a terminal receipt through updateTransactionReceipt,
 *   which is a receipt read by this environment's own RPC. A restored transaction therefore counts
 *   by its stored receipt: pending caps at `submitted`; a terminal receipt was read here.
 * - A restored check is history only. It never produces `verified`, is not the latest check and
 *   is returned in `history` with its original time and result.
 */
import type { AnchorTx, Receipt, TerminalReceipt, VerificationCheck } from '../model/types';
import type { VerifyResult } from './verify';

export type TxStatus = 'local' | 'submitted' | 'confirmed' | 'failed';
export type EventStatus = TxStatus | 'verified';
export type CheckResult = VerificationCheck['result'];
export type FailedCheck = VerificationCheck & { readonly result: 'mismatch' | 'not_found' };
export type MatchCheck = VerificationCheck & { readonly result: 'match' };

export interface StatusInput {
  readonly transactions: readonly AnchorTx[];
  readonly verifications: readonly VerificationCheck[];
}

interface Common {
  /** Checks marked restored, oldest first, to show as history ("from backup"). */
  readonly history: readonly VerificationCheck[];
  /** The transaction that decided the tx-derived status; null for `local`. */
  readonly transaction: AnchorTx | null;
  /** The tx-derived status (ignores checks). */
  readonly txStatus: TxStatus;
}

export type DerivedStatus =
  | (Common & {
      readonly status: 'verified';
      readonly check: MatchCheck;
      /** From the check: `check.checkedAt` and `check.blockNumber`. */
      readonly checkedAt: number;
      readonly blockNumber: string;
    })
  | (Common & {
      readonly status: TxStatus;
      /** Latest current check with result mismatch or not_found, shown alongside the status. */
      readonly check: FailedCheck | null;
    });

const TERMINAL_FAILED: readonly Receipt[] = ['reverted', 'dropped'] satisfies TerminalReceipt[];

/** Stable sort by checkedAt: among equal times the later array position is later. */
function byTime(checks: readonly VerificationCheck[]): VerificationCheck[] {
  return checks
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.checkedAt - b.c.checkedAt || a.i - b.i)
    .map((x) => x.c);
}

function latest(txs: readonly AnchorTx[]): AnchorTx | null {
  let best: AnchorTx | null = null;
  for (const t of txs) if (best === null || t.submittedAt >= best.submittedAt) best = t;
  return best;
}

function deriveTx(txs: readonly AnchorTx[]): { status: TxStatus; transaction: AnchorTx | null } {
  const success = latest(txs.filter((t) => t.receipt === 'success'));
  if (success) return { status: 'confirmed', transaction: success };
  const pending = latest(txs.filter((t) => t.receipt === 'pending'));
  if (pending) return { status: 'submitted', transaction: pending };
  if (txs.length > 0 && txs.every((t) => TERMINAL_FAILED.includes(t.receipt))) {
    return { status: 'failed', transaction: latest(txs) };
  }
  return { status: 'local', transaction: null };
}

export function deriveStatus(input: StatusInput): DerivedStatus {
  const { status: txStatus, transaction } = deriveTx(input.transactions);
  const history = byTime(input.verifications.filter((v) => v.restored === true));
  const current = byTime(input.verifications.filter((v) => v.restored !== true));
  const check = current.length > 0 ? current[current.length - 1] : undefined;
  const common: Common = { history, transaction, txStatus };
  if (check?.result === 'match') {
    return {
      ...common,
      status: 'verified',
      check: check as MatchCheck,
      checkedAt: check.checkedAt,
      blockNumber: check.blockNumber,
    };
  }
  return {
    ...common,
    status: txStatus,
    check: check === undefined ? null : (check as FailedCheck),
  };
}

const LABELS: Readonly<Record<TxStatus, string>> = {
  local: 'Local only',
  submitted: 'Submitted',
  confirmed: 'Confirmed',
  failed: 'Failed',
};

/**
 * The only producer of the user-visible word "Verified". A scan test (status.test.ts) fails if that
 * word appears in other non-test source files.
 */
export function statusLabel(derived: Pick<DerivedStatus, 'status'>): string {
  return derived.status === 'verified' ? 'Verified' : LABELS[derived.status];
}

/** Text for a restored check (R-18.4 AC2). `dateText` is formatted by the caller. */
export function previousCheckLabel(check: VerificationCheck, dateText: string): string {
  if (check.result === 'match') return `Previously verified on ${dateText} (from backup)`;
  return `Previously checked on ${dateText} (from backup): ${check.result}`;
}

/**
 * Label for the result of one verification run. A match reuses `statusLabel`, so this file stays
 * the only producer of the word "Verified"; every other result has its own neutral text.
 */
export function verifyResultLabel(result: Pick<VerifyResult, 'result'>): string {
  switch (result.result) {
    case 'match':
      return statusLabel({ status: 'verified' });
    case 'mismatch':
      return 'Does not match';
    case 'not_found':
      return 'Not found on chain';
    case 'error':
      return 'Could not check';
  }
}
