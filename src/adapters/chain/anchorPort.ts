/**
 * What the anchor pipeline needs from the chain (design 10.3 `anchor`, 10.4). Types and fixed
 * messages only: this file imports no viem, so the service that runs the pipeline stays out of
 * the chain chunk. `anchorChain.ts` implements `AnchorChain` with viem.
 *
 * Every failure carries a fixed, user-facing message. Messages never include RPC URLs, request
 * bodies, provider objects or stack text (R-9.3 AC5).
 */
import type { Address } from '../../core/model/types';
import type { Result } from '../../core/result';

export type AnchorFailureCode =
  | 'offline'
  | 'not_saved'
  | 'not_configured'
  | 'not_connected'
  | 'wrong_network'
  | 'account_changed'
  | 'no_code'
  | 'wrong_rpc_chain'
  | 'already_submitted'
  | 'already_anchored'
  | 'simulation_reverted'
  | 'user_rejected'
  | 'insufficient_funds'
  | 'nonce_error'
  | 'request_pending'
  | 'wallet_error'
  | 'bad_response'
  | 'rpc_error'
  | 'rpc_timeout'
  | 'persist_failed'
  | 'receipt_mismatch';

export interface AnchorFailure {
  readonly kind: 'anchor';
  readonly code: AnchorFailureCode;
  readonly message: string;
}

const MESSAGES: Readonly<Record<AnchorFailureCode, string>> = {
  offline: 'Submitting needs a connection to the network and to your account. You are offline.',
  not_saved:
    'This record is not saved to your account yet. Submitting waits until it is, so the record and its salt stay safe in your account.',
  not_configured: 'Anchoring is not available: the registry contract is not configured.',
  not_connected: 'No wallet is connected. Connect a wallet to submit.',
  wrong_network: 'Your wallet is not on Base Sepolia (chain id 84532). Switch the network first.',
  account_changed: 'The wallet account changed. Review the details and submit again.',
  no_code: 'Provenance contract not configured: there is no contract at the configured address.',
  wrong_rpc_chain: 'The RPC endpoint is not connected to Base Sepolia (chain id 84532).',
  already_submitted: 'A transaction for this record is already waiting for its receipt.',
  already_anchored: 'This record is already confirmed on Base Sepolia.',
  simulation_reverted:
    'The contract would reject this transaction, so nothing was sent. Your wallet was not asked to sign.',
  user_rejected: 'You declined the request in your wallet. Nothing was sent.',
  insufficient_funds:
    'Your wallet does not have enough Base Sepolia ETH to pay the network fee. Nothing was sent. Get test ETH from a Base Sepolia faucet and try again.',
  nonce_error:
    'The wallet reported a transaction ordering (nonce) problem. Nothing was recorded. Check pending transactions in your wallet and try again.',
  request_pending: 'Your wallet already has an open request. Open the wallet to continue.',
  wallet_error: 'The wallet could not complete the request. Nothing was recorded.',
  bad_response: 'The wallet returned an answer this app cannot read. Nothing was recorded.',
  rpc_error: 'The Base Sepolia RPC endpoint could not be reached or returned an error.',
  rpc_timeout: 'The Base Sepolia RPC endpoint did not answer in time.',
  persist_failed:
    'The transaction was sent, but this app could not save its hash. Copy the hash below and keep it.',
  receipt_mismatch:
    'The receipt for this hash is not an anchor call from this address to this contract, so it was not recorded as confirmed.',
};

export function anchorFailure(code: AnchorFailureCode): AnchorFailure {
  return { kind: 'anchor', code, message: MESSAGES[code] };
}

/** A receipt as read from the app's own RPC. */
export interface ReceiptRead {
  readonly status: 'success' | 'reverted';
  readonly blockNumber: bigint;
  /** Lower-case, or null when the node did not report it. */
  readonly from: Address | null;
  readonly to: Address | null;
}

/** An anchor found on chain for (submitter, eventHash). */
export interface FoundAnchor {
  readonly txHash: `0x${string}`;
  readonly blockNumber: bigint;
  /** Block time of the anchor, unix seconds. */
  readonly timestamp: bigint;
}

export type ChainResult<T> = Result<T, AnchorFailure>;

export interface AnchorChain {
  /** The registry contract this chain object is bound to. */
  readonly contract: Address;
  /** Chain id the app's own RPC reports. */
  rpcChainId: () => Promise<ChainResult<number>>;
  /** True when bytecode exists at the registry address. */
  hasContractCode: () => Promise<ChainResult<boolean>>;
  /** `eth_chainId` read from the connected wallet. Null when the wallet's answer is unreadable. */
  walletChainId: () => Promise<ChainResult<number | null>>;
  /** `simulateContract(anchor(hash))` through the app's RPC. Never asks the wallet. */
  simulate: (args: { account: Address; eventHash: `0x${string}` }) => Promise<ChainResult<void>>;
  /** The only call that reaches `eth_sendTransaction`. Returns the hash the wallet returned. */
  send: (args: {
    account: Address;
    eventHash: `0x${string}`;
  }) => Promise<ChainResult<`0x${string}`>>;
  /** One receipt read. `null` when the node has no receipt for the hash. */
  getReceipt: (hash: `0x${string}`) => Promise<ChainResult<ReceiptRead | null>>;
  /** Polls until a receipt exists (and is buried by the confirmation threshold) or the time is up (`null`). */
  waitForReceipt: (
    hash: `0x${string}`,
    options?: { readonly timeoutMs?: number },
  ) => Promise<ChainResult<ReceiptRead | null>>;
  /** Whether the node still knows the transaction (pending pool or mined). */
  isTransactionKnown: (hash: `0x${string}`) => Promise<ChainResult<boolean>>;
  /** Recovery (R-8.9 AC8): the `EventAnchored` log of (submitter, eventHash), or null. */
  findAnchor: (args: {
    submitter: Address;
    eventHash: `0x${string}`;
  }) => Promise<ChainResult<FoundAnchor | null>>;
}
