/**
 * Public client and read helpers (P11.5, design 10.3 `publicClient`). The client uses viem's
 * HTTP transport only. It needs no wallet and is the source of truth for verification reads.
 *
 * Callers depend on `ChainRpc`, a three-method surface, so tests can supply a mock and the
 * rest of the app never handles a viem client object.
 */
import { createPublicClient, http, type Chain } from 'viem';
import { baseSepolia } from 'viem/chains';
import { err, ok, type Result } from '../../core/result';
import type { Address } from '../../core/model';
import { BASE_SEPOLIA_CHAIN_ID, type ChainConfig } from './config';
import { chainError, classifyRpcError, type ChainError } from './errors';
import { registryAbi } from './registryAbi';

export const RPC_TIMEOUT_MS = 10_000;
export const RPC_RETRY_COUNT = 1;

/** Base Sepolia (84532) as viem defines it. */
export const baseSepoliaChain: Chain = baseSepolia;

export interface ChainRpc {
  getChainId: () => Promise<number>;
  /** `undefined` or `0x` when no contract is deployed at the address. */
  getCode: (address: Address) => Promise<string | undefined>;
  getBlockNumber: () => Promise<bigint>;
  /** `getAnchor(submitter, eventHash)` at `blockNumber`; the raw decoded return value. */
  readAnchor: (args: {
    contract: Address;
    submitter: Address;
    eventHash: `0x${string}`;
    blockNumber: bigint;
  }) => Promise<unknown>;
}

export function createViemRpc(config: Pick<ChainConfig, 'rpcUrl'>): ChainRpc {
  const client = createPublicClient({
    chain: baseSepolia,
    transport: http(config.rpcUrl, { timeout: RPC_TIMEOUT_MS, retryCount: RPC_RETRY_COUNT }),
  });
  return {
    getChainId: () => client.getChainId(),
    getCode: (address) => client.getCode({ address }),
    getBlockNumber: () => client.getBlockNumber(),
    readAnchor: ({ contract, submitter, eventHash, blockNumber }) =>
      client.readContract({
        address: contract,
        abi: registryAbi,
        functionName: 'getAnchor',
        args: [submitter, eventHash],
        blockNumber,
      }),
  };
}

async function guarded<T>(run: () => Promise<T>): Promise<Result<T, ChainError>> {
  try {
    return ok(await run());
  } catch (error) {
    return err(classifyRpcError(error));
  }
}

/** The RPC must report Base Sepolia. A mismatch is `wrong_chain`. */
export async function checkRpcChain(rpc: ChainRpc): Promise<Result<void, ChainError>> {
  const id = await guarded(() => rpc.getChainId());
  if (!id.ok) return id;
  return id.value === BASE_SEPOLIA_CHAIN_ID ? ok(undefined) : err(chainError('wrong_chain'));
}

/** Contract bytecode at `address`. An empty result is `no_code`. */
export async function getCode(
  rpc: ChainRpc,
  address: Address,
): Promise<Result<string, ChainError>> {
  const code = await guarded(() => rpc.getCode(address));
  if (!code.ok) return code;
  if (code.value === undefined || code.value === '0x' || code.value === '') {
    return err(chainError('no_code'));
  }
  return ok(code.value);
}

export interface AnchorRead {
  readonly exists: boolean;
  /** Block timestamp of the anchor, unix seconds. `0n` when `exists` is false. */
  readonly timestamp: bigint;
  /** The block the read was pinned to. */
  readonly blockNumber: bigint;
}

function decodeAnchor(value: unknown): { exists: boolean; timestamp: bigint } | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [exists, timestamp] = value as unknown[];
  if (typeof exists !== 'boolean' || typeof timestamp !== 'bigint' || timestamp < 0n) return null;
  // The contract stores 0 for "unset", so exists and a zero timestamp cannot both hold.
  if (exists !== timestamp > 0n) return null;
  return { exists, timestamp };
}

/**
 * `getAnchor(submitter, eventHash)` pinned to the latest block seen just before the read, so the
 * result can be reported "against block N".
 */
export async function getAnchor(
  rpc: ChainRpc,
  args: { contract: Address; submitter: Address; eventHash: `0x${string}` },
): Promise<Result<AnchorRead, ChainError>> {
  const block = await guarded(() => rpc.getBlockNumber());
  if (!block.ok) return block;
  const raw = await guarded(() => rpc.readAnchor({ ...args, blockNumber: block.value }));
  if (!raw.ok) return raw;
  const decoded = decodeAnchor(raw.value);
  if (decoded === null) return err(chainError('abi_decode'));
  return ok({ ...decoded, blockNumber: block.value });
}
