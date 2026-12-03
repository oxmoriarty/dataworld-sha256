/**
 * Typed chain errors (design 10.3 `errors`, R-8.8, R-9.3 AC3). Every error carries a fixed,
 * user-facing message. Messages never include RPC URLs, request bodies, provider objects or
 * stack text, because viem error messages contain all of those.
 */
import {
  AbiDecodingDataSizeTooSmallError,
  AbiDecodingZeroDataError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  TimeoutError,
} from 'viem';

export type ChainErrorCode =
  | 'address_unset'
  | 'address_invalid'
  | 'rpc_url_invalid'
  | 'no_code'
  | 'wrong_chain'
  | 'rpc_error'
  | 'rpc_timeout'
  | 'contract_revert'
  | 'abi_decode';

export interface ChainError {
  readonly kind: 'chain';
  readonly code: ChainErrorCode;
  readonly message: string;
}

const MESSAGES: Readonly<Record<ChainErrorCode, string>> = {
  address_unset:
    'Anchoring is not available: the registry contract address is not configured (VITE_REGISTRY_ADDRESS).',
  address_invalid:
    'Anchoring is not available: the configured registry contract address is not a valid address.',
  rpc_url_invalid:
    'The configured Base Sepolia RPC URL (VITE_BASE_RPC_URL) is not a valid HTTPS URL.',
  no_code: 'There is no contract at the configured registry address on this network.',
  wrong_chain: 'The RPC endpoint is not connected to Base Sepolia (chain id 84532).',
  rpc_error: 'The Base Sepolia RPC endpoint could not be reached or returned an error.',
  rpc_timeout: 'The Base Sepolia RPC endpoint did not answer in time.',
  contract_revert: 'The registry contract rejected the read.',
  abi_decode: 'The registry contract returned data this app cannot read.',
};

export function chainError(code: ChainErrorCode): ChainError {
  return { kind: 'chain', code, message: MESSAGES[code] };
}

/** True when `error`, or any error in its `cause` chain, satisfies `test`. */
function chainHas(error: unknown, test: (e: unknown) => boolean): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    if (test(current)) return true;
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Maps whatever a viem call threw to a typed error. Timeout, revert and decoding failures are
 * recognised through viem's error classes anywhere in the cause chain; the rest is `rpc_error`.
 */
export function classifyRpcError(error: unknown): ChainError {
  if (
    chainHas(
      error,
      (e) => e instanceof TimeoutError || (e instanceof Error && e.name === 'TimeoutError'),
    )
  ) {
    return chainError('rpc_timeout');
  }
  if (chainHas(error, (e) => e instanceof ContractFunctionRevertedError)) {
    return chainError('contract_revert');
  }
  if (
    chainHas(
      error,
      (e) =>
        e instanceof AbiDecodingZeroDataError ||
        e instanceof AbiDecodingDataSizeTooSmallError ||
        e instanceof ContractFunctionZeroDataError,
    )
  ) {
    return chainError('abi_decode');
  }
  return chainError('rpc_error');
}
