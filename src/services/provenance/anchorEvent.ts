/**
 * The anchor pipeline (design 10.3 `anchor`, 10.4 persist-before-sign, R-8.6, R-8.9, R-9.2 to R-9.4).
 *
 * Two user-visible phases, and the wallet is asked to sign only in the second:
 *
 * 1. `prepareAnchor` (after the user clicked Submit): the event must already be saved to the
 *    account, the device online, the contract configured with bytecode, the wallet connected on
 *    Base Sepolia, and `simulateContract(anchor(hash))` must succeed. It sends nothing and asks
 *    the wallet for nothing. Its result feeds the pre-sign dialog.
 * 2. `submitPrepared` (only from the dialog's confirm handler): re-checks the wallet account and
 *    chain, sends exactly one transaction, writes the transaction fact (`receipt: 'pending'`)
 *    through the repository at once, then reads the receipt from the app's own RPC and updates it.
 *
 * Transaction facts reach the repository the moment the wallet returns a hash. With the device
 * and outbox repository that is one local transaction that also queues `tx.insert`; the outbox
 * orders it after the event's own insert. The status of an event is never set here: it is derived
 * from these facts (`core/events/status`).
 *
 * No hash, receipt or block number is invented. A hash comes from the wallet's return value or an
 * on-chain log, a receipt from the app's RPC.
 */
import {
  type AnchorChain,
  type AnchorFailure,
  anchorFailure,
} from '../../adapters/chain/anchorPort';
import type { WalletSessionState } from '../../adapters/chain/walletSession';
import { deriveStatus } from '../../core/events';
import type { Address, AnchorTx, ProvenanceEvent } from '../../core/model/types';
import { err, ok, type Result } from '../../core/result';
import type { ProvenanceRepository } from '../repositories';

/** After this long without a receipt, an unknown transaction is recorded as dropped (R-9.4 AC5). */
export const DROPPED_AFTER_SECONDS = 30 * 60;
/** A pending transaction younger than this is watched again after a reload. */
export const RECENT_SECONDS = 10 * 60;
/** Attempts to save the transaction fact before the hash is shown on its own (design 10.4). */
export const PERSIST_ATTEMPTS = 2;

export interface AnchorDeps {
  readonly chain: AnchorChain;
  readonly repository: Pick<
    ProvenanceRepository,
    'getEvent' | 'addTransaction' | 'updateTransactionReceipt'
  >;
  /** The wallet store's state. Only status and address are read. */
  readonly wallet: { readonly getState: () => WalletSessionState };
  readonly isOnline: () => boolean;
  /** True only when the event is confirmed saved to the user's account (not just on this device). */
  readonly isSavedToAccount: (eventId: string) => Promise<boolean>;
  /** Integer unix seconds. */
  readonly now: () => number;
  /** A fresh UUID. */
  readonly newId: () => string;
  readonly receiptWaitMs?: number;
}

/** What the pre-sign dialog shows (R-8.6 AC2). All values come from checks that just ran. */
export interface PreparedAnchor {
  readonly eventId: string;
  readonly eventHash: `0x${string}`;
  readonly account: Address;
  readonly contract: Address;
  readonly chainId: 84532;
}

export type AnchorStage = 'checking' | 'awaiting_wallet' | 'saving' | 'waiting_receipt';

export type SettleResult =
  | { readonly kind: 'confirmed' | 'reverted' | 'dropped'; readonly transaction: AnchorTx }
  | { readonly kind: 'pending'; readonly transaction: AnchorTx }
  | {
      readonly kind: 'check_failed';
      readonly failure: AnchorFailure;
      readonly transaction: AnchorTx;
    };

export type AnchorOutcome =
  /** The user declined in the wallet (4001). Nothing was sent and nothing is persisted. */
  | { readonly kind: 'rejected' }
  /** Nothing was broadcast. */
  | { readonly kind: 'failed'; readonly failure: AnchorFailure }
  /** Broadcast, but the fact could not be saved. The hash must be shown and kept by the user. */
  | {
      readonly kind: 'unsaved';
      readonly transaction: AnchorTx;
      readonly failure: AnchorFailure;
      readonly accountChanged: boolean;
    }
  /** Broadcast and saved. `settle` is what the receipt read found. */
  | {
      readonly kind: 'sent';
      readonly transaction: AnchorTx;
      readonly settle: SettleResult;
      readonly accountChanged: boolean;
    };

const fail = (code: Parameters<typeof anchorFailure>[0]): Result<never, AnchorFailure> =>
  err(anchorFailure(code));

function readyAccount(state: WalletSessionState): Result<Address, AnchorFailure> {
  if (state.status === 'connected') return ok(state.address);
  return fail(state.status === 'wrong_network' ? 'wrong_network' : 'not_connected');
}

/** Steps 5 to 7 of design 10.4. Sends nothing and never asks the wallet to sign. */
export async function prepareAnchor(
  deps: AnchorDeps,
  eventId: string,
): Promise<Result<PreparedAnchor, AnchorFailure>> {
  if (!deps.isOnline()) return fail('offline');
  const stored = await deps.repository.getEvent(eventId);
  if (!stored.ok) return fail('not_saved');
  const event = stored.value;
  if (!(await deps.isSavedToAccount(eventId))) return fail('not_saved');

  const status = deriveStatus(event);
  if (status.txStatus === 'confirmed') return fail('already_anchored');
  if (status.txStatus === 'submitted') return fail('already_submitted');

  const account = readyAccount(deps.wallet.getState());
  if (!account.ok) return account;

  const rpcChain = await deps.chain.rpcChainId();
  if (!rpcChain.ok) return rpcChain;
  if (rpcChain.value !== 84532) return fail('wrong_rpc_chain');
  const code = await deps.chain.hasContractCode();
  if (!code.ok) return code;
  if (!code.value) return fail('no_code');

  const walletChain = await deps.chain.walletChainId();
  if (!walletChain.ok) return walletChain;
  if (walletChain.value !== 84532) return fail('wrong_network');
  // The account may have changed while the checks ran.
  const again = readyAccount(deps.wallet.getState());
  if (!again.ok) return again;
  if (again.value !== account.value) return fail('account_changed');

  const eventHash = event.eventHash;
  const simulated = await deps.chain.simulate({ account: account.value, eventHash });
  if (!simulated.ok) return simulated;
  return ok({
    eventId,
    eventHash,
    account: account.value,
    contract: deps.chain.contract,
    chainId: 84532,
  });
}

async function saveFact(
  deps: AnchorDeps,
  eventId: string,
  fact: AnchorTx,
): Promise<Result<AnchorTx, AnchorFailure>> {
  for (let attempt = 0; attempt < PERSIST_ATTEMPTS; attempt += 1) {
    const saved = await deps.repository.addTransaction(eventId, fact);
    if (saved.ok) return ok(saved.value);
    if (saved.error.kind === 'conflict') {
      // The hash is already recorded for this chain: use the stored fact, not a second one.
      const stored = await deps.repository.getEvent(eventId);
      const existing = stored.ok
        ? stored.value.transactions.find((t) => t.txHash === fact.txHash)
        : undefined;
      if (existing) return ok(existing);
    }
  }
  return fail('persist_failed');
}

/**
 * Steps 8 to 11 of design 10.4. Call it only from the confirm handler of the pre-sign dialog.
 * Exactly one `eth_sendTransaction` results from one call.
 */
export async function submitPrepared(
  deps: AnchorDeps,
  prepared: PreparedAnchor,
  onStage?: (stage: AnchorStage) => void,
): Promise<AnchorOutcome> {
  if (!deps.isOnline()) return { kind: 'failed', failure: anchorFailure('offline') };
  // Chain and account are checked again immediately before sending (R-9.2 AC2, AC3).
  const state = deps.wallet.getState();
  const ready = readyAccount(state);
  if (!ready.ok) return { kind: 'failed', failure: ready.error };
  if (ready.value !== prepared.account) {
    return { kind: 'failed', failure: anchorFailure('account_changed') };
  }
  const chain = await deps.chain.walletChainId();
  if (!chain.ok) return { kind: 'failed', failure: chain.error };
  if (chain.value !== 84532) return { kind: 'failed', failure: anchorFailure('wrong_network') };
  const latest = readyAccount(deps.wallet.getState());
  if (!latest.ok || latest.value !== prepared.account) {
    return { kind: 'failed', failure: anchorFailure('account_changed') };
  }

  onStage?.('awaiting_wallet');
  const sent = await deps.chain.send({ account: prepared.account, eventHash: prepared.eventHash });
  if (!sent.ok) {
    return sent.error.code === 'user_rejected'
      ? { kind: 'rejected' }
      : { kind: 'failed', failure: sent.error };
  }

  const after = deps.wallet.getState();
  const accountChanged = !(after.status === 'connected' && after.address === prepared.account);
  const fact: AnchorTx = {
    id: deps.newId(),
    txHash: sent.value,
    chainId: 84532,
    contract: prepared.contract,
    submitter: prepared.account,
    submittedAt: deps.now(),
    receipt: 'pending',
  };
  onStage?.('saving');
  const saved = await saveFact(deps, prepared.eventId, fact);
  if (!saved.ok) {
    return { kind: 'unsaved', transaction: fact, failure: saved.error, accountChanged };
  }
  onStage?.('waiting_receipt');
  const settle = await settleTransaction(deps, saved.value, { wait: true });
  return { kind: 'sent', transaction: saved.value, settle, accountChanged };
}

/**
 * Saves a fact again after `unsaved` (the hash is still the wallet's), then reads its receipt.
 */
export async function saveUnsavedTransaction(
  deps: AnchorDeps,
  eventId: string,
  fact: AnchorTx,
): Promise<Result<SettleResult, AnchorFailure>> {
  const saved = await saveFact(deps, eventId, fact);
  if (!saved.ok) return saved;
  return ok(await settleTransaction(deps, saved.value, { wait: true }));
}

function matchesAnchor(
  receipt: { readonly from: Address | null; readonly to: Address | null },
  tx: AnchorTx,
): boolean {
  return receipt.to === tx.contract && receipt.from === tx.submitter;
}

/**
 * Reads the receipt of one stored transaction from the app's RPC and records the result. `wait`
 * polls until a receipt shows or the wait ends. A transaction that is still unknown to the node
 * after `DROPPED_AFTER_SECONDS` is recorded as dropped; before that, no receipt means pending.
 */
export async function settleTransaction(
  deps: AnchorDeps,
  tx: AnchorTx,
  options: { readonly wait: boolean },
): Promise<SettleResult> {
  if (tx.receipt !== 'pending') {
    // Already terminal: nothing to read.
    return {
      kind:
        tx.receipt === 'success' ? 'confirmed' : tx.receipt === 'reverted' ? 'reverted' : 'dropped',
      transaction: tx,
    };
  }
  const read = options.wait
    ? await deps.chain.waitForReceipt(
        tx.txHash,
        deps.receiptWaitMs === undefined ? undefined : { timeoutMs: deps.receiptWaitMs },
      )
    : await deps.chain.getReceipt(tx.txHash);
  if (!read.ok) return { kind: 'check_failed', failure: read.error, transaction: tx };

  if (read.value === null) {
    if (deps.now() - tx.submittedAt < DROPPED_AFTER_SECONDS) {
      return { kind: 'pending', transaction: tx };
    }
    const known = await deps.chain.isTransactionKnown(tx.txHash);
    if (!known.ok) return { kind: 'check_failed', failure: known.error, transaction: tx };
    if (known.value) return { kind: 'pending', transaction: tx };
    const dropped = await deps.repository.updateTransactionReceipt(tx.id, { receipt: 'dropped' });
    return dropped.ok
      ? { kind: 'dropped', transaction: dropped.value }
      : { kind: 'check_failed', failure: anchorFailure('persist_failed'), transaction: tx };
  }

  const receipt = read.value;
  if (!matchesAnchor(receipt, tx)) {
    return { kind: 'check_failed', failure: anchorFailure('receipt_mismatch'), transaction: tx };
  }
  const updated = await deps.repository.updateTransactionReceipt(tx.id, {
    receipt: receipt.status,
    blockNumber: receipt.blockNumber.toString(),
  });
  if (!updated.ok) {
    return { kind: 'check_failed', failure: anchorFailure('persist_failed'), transaction: tx };
  }
  return {
    kind: receipt.status === 'success' ? 'confirmed' : 'reverted',
    transaction: updated.value,
  };
}

/**
 * After a reload or a sync: reads the receipt of every pending transaction of `events` (R-8.7 AC5,
 * R-9.4 AC3). Needs no wallet. A recent transaction is watched for a while, an older one is read
 * once. Returns the settled results; the caller reloads the events.
 */
export async function resumePendingReceipts(
  deps: AnchorDeps,
  events: readonly ProvenanceEvent[],
): Promise<readonly SettleResult[]> {
  if (!deps.isOnline()) return [];
  const results: SettleResult[] = [];
  for (const event of events) {
    for (const tx of event.transactions) {
      if (tx.receipt !== 'pending') continue;
      const recent = deps.now() - tx.submittedAt < RECENT_SECONDS;
      results.push(await settleTransaction(deps, tx, { wait: recent }));
    }
  }
  return results;
}

export type RecoveryOutcome =
  | { readonly kind: 'recovered'; readonly transaction: AnchorTx }
  | { readonly kind: 'already_recorded'; readonly transaction: AnchorTx }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed'; readonly failure: AnchorFailure };

/**
 * Log-scan recovery (R-8.9 AC8): finds the `EventAnchored` log of (connected address, event hash)
 * and records the transaction it came from. Needs a connected wallet only to know the address.
 */
export async function recoverAnchor(deps: AnchorDeps, eventId: string): Promise<RecoveryOutcome> {
  if (!deps.isOnline()) return { kind: 'failed', failure: anchorFailure('offline') };
  const account = readyAccount(deps.wallet.getState());
  if (!account.ok) {
    // A wallet on another network still has an address, but recovery asks for a connected wallet.
    return { kind: 'failed', failure: account.error };
  }
  const stored = await deps.repository.getEvent(eventId);
  if (!stored.ok) return { kind: 'failed', failure: anchorFailure('not_saved') };
  const event = stored.value;
  const found = await deps.chain.findAnchor({
    submitter: account.value,
    eventHash: event.eventHash,
  });
  if (!found.ok) return { kind: 'failed', failure: found.error };
  if (found.value === null) return { kind: 'none' };
  const anchor = found.value;
  const existing = event.transactions.find((t) => t.txHash === anchor.txHash);
  if (existing) return { kind: 'already_recorded', transaction: existing };

  const receipt = await deps.chain.getReceipt(anchor.txHash);
  if (!receipt.ok) return { kind: 'failed', failure: receipt.error };
  if (receipt.value?.status !== 'success') {
    return { kind: 'failed', failure: anchorFailure('receipt_mismatch') };
  }
  const fact: AnchorTx = {
    id: deps.newId(),
    txHash: anchor.txHash,
    chainId: 84532,
    contract: deps.chain.contract,
    submitter: account.value,
    submittedAt: Number(anchor.timestamp),
    receipt: 'success',
    blockNumber: receipt.value.blockNumber.toString(),
  };
  if (!matchesAnchor(receipt.value, fact)) {
    return { kind: 'failed', failure: anchorFailure('receipt_mismatch') };
  }
  const saved = await saveFact(deps, eventId, fact);
  return saved.ok
    ? { kind: 'recovered', transaction: saved.value }
    : { kind: 'failed', failure: saved.error };
}
