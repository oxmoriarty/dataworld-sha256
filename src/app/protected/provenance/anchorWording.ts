import type { AnchorFailure } from '../../../adapters/chain/anchorPort';
import type { AnchorStage, SettleResult } from '../../../services/provenance/anchorEvent';

export const SUBMIT_LABEL = 'Submit to Base Sepolia';

export const OFFLINE_REASON =
  'You are offline. Submitting, receipt checks and recovery need a connection to the network and to your account.';

export const NOT_SAVED_REASON =
  'This record is not saved to your account yet. Submitting waits until it is, so the record and its salt stay safe in your account.';

export const SYNC_WAIT_REASON =
  'Changes on this device are still waiting to sync to your account. Submitting is available once they have synced.';

export const STAGE_TEXT: Readonly<Record<AnchorStage | 'checking', string>> = {
  checking: 'Checking the contract, the network and your wallet. Nothing is sent yet.',
  awaiting_wallet: 'Waiting for you to approve the transaction in your wallet.',
  saving: 'Saving the transaction hash to your records.',
  waiting_receipt: 'Waiting for Base Sepolia to include the transaction.',
};

export const PENDING_TEXT =
  'The transaction is saved and has no receipt yet. This page checks again after a reload, and you can check now.';

export const DROPPED_TEXT =
  'The network no longer knows this transaction, so it was replaced or dropped. Nothing was anchored by it. You can submit again.';

export const REVERTED_TEXT =
  'The transaction was included but reverted, so nothing was anchored. You can submit again.';

export const ACCOUNT_CHANGED_TEXT =
  'The wallet account changed while this transaction was open. The transaction was requested from the account shown in the dialog.';

export const RECOVERY_NONE_TEXT =
  'No anchor of this record by the connected address was found on Base Sepolia.';
export const RECOVERY_FOUND_TEXT =
  'Found an anchor of this record by the connected address and recorded its transaction.';
export const RECOVERY_KNOWN_TEXT = 'The transaction of this anchor is already recorded.';

/** Message for a failed step. Insufficient funds keeps its faucet pointer in the UI. */
export function failureText(failure: AnchorFailure): string {
  return failure.message;
}

/** Text for the result of reading one receipt. */
export function settleText(result: SettleResult): string {
  switch (result.kind) {
    case 'confirmed':
      return `Confirmed in block ${result.transaction.blockNumber ?? 'unknown'}.`;
    case 'reverted':
      return REVERTED_TEXT;
    case 'dropped':
      return DROPPED_TEXT;
    case 'pending':
      return PENDING_TEXT;
    case 'check_failed':
      return result.failure.message;
  }
}
