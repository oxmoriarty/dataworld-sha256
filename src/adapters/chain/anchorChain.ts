/**
 * The viem implementation of `AnchorChain` (design 10.3 `anchor`, R-8.6, R-9.2, R-9.3, R-9.4).
 *
 * - Reads, simulation and receipts go through the app's own public client (HTTP transport only).
 * - `send` is the only function that reaches the wallet with a transaction. It encodes exactly
 *   `anchor(bytes32)`: the 4-byte selector plus one 32-byte argument, nothing else.
 * - The wallet is used through the provider the user chose (`getProvider`), and only after the
 *   pipeline has saved the record and the user confirmed the dialog.
 * - Receipt truth comes from the app's own RPC: the receipt of exactly the recorded hash.
 */
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  http,
  InsufficientFundsError,
  NonceMaxValueError,
  NonceTooHighError,
  NonceTooLowError,
  TimeoutError,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  UserRejectedRequestError,
  ContractFunctionRevertedError,
  type Transport,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import { err, ok } from '../../core/result';
import type { Address } from '../../core/model/types';
import {
  anchorFailure,
  type AnchorChain,
  type AnchorFailure,
  type ChainResult,
  type FoundAnchor,
  type ReceiptRead,
} from './anchorPort';
import type { ChainConfig } from './config';
import { CONFIRMATION_BLOCKS } from './constants';
import { parseHexQuantity, providerErrorCodes, type Eip1193Provider } from './eip1193';
import { classifyRpcError } from './errors';
import { registryAbi } from './registryAbi';

export const RECEIPT_POLL_INTERVAL_MS = 2_000;
export const RECEIPT_WAIT_TIMEOUT_MS = 120_000;
const RPC_TIMEOUT_MS = 10_000;
const USER_REJECTED = 4001;
const REQUEST_PENDING = -32002;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** `anchor(bytes32)` calldata: the selector and one 32-byte argument (R-8.6 AC1). */
export function encodeAnchorCalldata(eventHash: `0x${string}`): `0x${string}` {
  return encodeFunctionData({ abi: registryAbi, functionName: 'anchor', args: [eventHash] });
}

/** True when `error` or any error in its `cause` chain satisfies `test`. */
function causeHas(error: unknown, test: (e: unknown) => boolean): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    if (test(current)) return true;
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function revertedWith(error: unknown, name: string): boolean {
  return causeHas(
    error,
    (e) => e instanceof ContractFunctionRevertedError && e.data?.errorName === name,
  );
}

function messageMatches(error: unknown, pattern: RegExp): boolean {
  return causeHas(error, (e) => e instanceof Error && pattern.test(e.message.slice(0, 2_000)));
}

/** Failure of a simulation (`eth_call` through the app's RPC). */
export function classifySimulationError(error: unknown): AnchorFailure {
  if (revertedWith(error, 'AlreadyAnchored')) return anchorFailure('already_anchored');
  if (causeHas(error, (e) => e instanceof ContractFunctionRevertedError)) {
    return anchorFailure('simulation_reverted');
  }
  const mapped = classifyRpcError(error);
  return anchorFailure(mapped.code === 'rpc_timeout' ? 'rpc_timeout' : 'rpc_error');
}

/** Failure of the wallet request (`eth_sendTransaction`). */
export function classifySendError(error: unknown): AnchorFailure {
  const codes = providerErrorCodes(error);
  if (
    codes.includes(USER_REJECTED) ||
    causeHas(error, (e) => e instanceof UserRejectedRequestError)
  ) {
    return anchorFailure('user_rejected');
  }
  if (codes.includes(REQUEST_PENDING)) return anchorFailure('request_pending');
  if (
    causeHas(error, (e) => e instanceof InsufficientFundsError) ||
    messageMatches(error, /insufficient funds/i)
  ) {
    return anchorFailure('insufficient_funds');
  }
  if (
    causeHas(
      error,
      (e) =>
        e instanceof NonceTooLowError ||
        e instanceof NonceTooHighError ||
        e instanceof NonceMaxValueError,
    ) ||
    messageMatches(error, /nonce/i)
  ) {
    return anchorFailure('nonce_error');
  }
  if (causeHas(error, (e) => e instanceof TimeoutError)) return anchorFailure('rpc_timeout');
  return anchorFailure('wallet_error');
}

function rpcFailure(error: unknown): AnchorFailure {
  return anchorFailure(
    classifyRpcError(error).code === 'rpc_timeout' ? 'rpc_timeout' : 'rpc_error',
  );
}

async function guarded<T>(run: () => Promise<T>): Promise<ChainResult<T>> {
  try {
    return ok(await run());
  } catch (error) {
    return err(rpcFailure(error));
  }
}

export interface AnchorChainOptions {
  readonly config: Pick<ChainConfig, 'contract' | 'rpcUrl'>;
  /** The provider of the connected wallet, or null. Read at call time, never kept. */
  readonly getProvider: () => Eip1193Provider | null;
  /** Tests only: replaces the HTTP transport of the public client. */
  readonly transport?: Transport;
  readonly pollIntervalMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly nowMs?: () => number;
}

function lower(value: unknown): Address | null {
  return typeof value === 'string' && ADDRESS.test(value) ? (value.toLowerCase() as Address) : null;
}

export function createAnchorChain(options: AnchorChainOptions): AnchorChain {
  const { contract } = options.config;
  const client = createPublicClient({
    chain: baseSepolia,
    transport:
      options.transport ?? http(options.config.rpcUrl, { timeout: RPC_TIMEOUT_MS, retryCount: 1 }),
  });
  const pollMs = options.pollIntervalMs ?? RECEIPT_POLL_INTERVAL_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const nowMs = options.nowMs ?? (() => Date.now());

  const readReceipt = async (hash: `0x${string}`): Promise<ReceiptRead | null> => {
    let receipt;
    try {
      receipt = await client.getTransactionReceipt({ hash });
    } catch (error) {
      if (causeHas(error, (e) => e instanceof TransactionReceiptNotFoundError)) return null;
      throw error;
    }
    // Only the receipt of exactly this hash counts. A node answering for another hash is ignored.
    if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) return null;
    // The threshold is a named constant (1 by default): one block needs no extra read.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (CONFIRMATION_BLOCKS > 1) {
      const latest = await client.getBlockNumber();
      if (latest + 1n < receipt.blockNumber + BigInt(CONFIRMATION_BLOCKS)) return null;
    }
    return {
      status: receipt.status,
      blockNumber: receipt.blockNumber,
      from: lower(receipt.from),
      to: lower(receipt.to),
    };
  };

  return {
    contract,
    rpcChainId: () => guarded(() => client.getChainId()),
    hasContractCode: () =>
      guarded(async () => {
        const code = await client.getCode({ address: contract });
        return code !== undefined && code !== '0x';
      }),

    async walletChainId() {
      const provider = options.getProvider();
      if (!provider) return err(anchorFailure('not_connected'));
      try {
        return ok(parseHexQuantity(await provider.request({ method: 'eth_chainId' })));
      } catch (error) {
        return err(classifySendError(error));
      }
    },

    async simulate({ account, eventHash }) {
      try {
        await client.simulateContract({
          address: contract,
          abi: registryAbi,
          functionName: 'anchor',
          args: [eventHash],
          account,
        });
        return ok(undefined);
      } catch (error) {
        return err(classifySimulationError(error));
      }
    },

    async send({ account, eventHash }) {
      const provider = options.getProvider();
      if (!provider) return err(anchorFailure('not_connected'));
      try {
        const wallet = createWalletClient({
          account,
          chain: baseSepolia,
          transport: custom(provider),
        });
        const hash: unknown = await wallet.writeContract({
          address: contract,
          abi: registryAbi,
          functionName: 'anchor',
          args: [eventHash],
        });
        if (typeof hash !== 'string' || !HASH.test(hash)) return err(anchorFailure('bad_response'));
        return ok(hash.toLowerCase() as `0x${string}`);
      } catch (error) {
        return err(classifySendError(error));
      }
    },

    getReceipt: (hash) => guarded(() => readReceipt(hash)),

    async waitForReceipt(hash, waitOptions) {
      const deadline = nowMs() + (waitOptions?.timeoutMs ?? RECEIPT_WAIT_TIMEOUT_MS);
      for (;;) {
        const read = await guarded(() => readReceipt(hash));
        if (!read.ok || read.value !== null) return read;
        if (nowMs() >= deadline) return ok(null);
        await sleep(pollMs);
      }
    },

    isTransactionKnown: (hash) =>
      guarded(async () => {
        try {
          await client.getTransaction({ hash });
          return true;
        } catch (error) {
          if (causeHas(error, (e) => e instanceof TransactionNotFoundError)) return false;
          throw error;
        }
      }),

    async findAnchor({ submitter, eventHash }) {
      return guarded(async (): Promise<FoundAnchor | null> => {
        const raw = await client.readContract({
          address: contract,
          abi: registryAbi,
          functionName: 'getAnchor',
          args: [submitter, eventHash],
        });
        const [exists, timestamp] = raw;
        if (!exists) return null;
        // The anchor time is the timestamp of its block, and block times only increase: search
        // for that block, then read the one log in it.
        let low = 0n;
        let high = await client.getBlockNumber();
        let found: bigint | null = null;
        while (low <= high) {
          const mid = (low + high) / 2n;
          const block = await client.getBlock({ blockNumber: mid });
          if (block.timestamp === timestamp) {
            found = mid;
            break;
          }
          if (block.timestamp < timestamp) low = mid + 1n;
          else high = mid - 1n;
        }
        if (found === null) return null;
        const logs = await client.getLogs({
          address: contract,
          event: registryAbi[2],
          args: { submitter, eventHash },
          fromBlock: found,
          toBlock: found,
        });
        const log = logs[0];
        if (!log?.transactionHash) return null;
        return { txHash: log.transactionHash, blockNumber: found, timestamp };
      });
    },
  };
}
