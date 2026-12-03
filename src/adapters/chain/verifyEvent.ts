/**
 * `verifyEvent` (P12.1, design 10.6, R-10.1): recompute the hash, check chain and contract,
 * read `getAnchor(submitter, hash)` and compare. Needs no wallet and no Supabase: only a
 * `ChainRpc` (a public client) and the injected Keccak-256.
 *
 * Order: everything that works offline comes first (input, hash, salt, chain and contract
 * against the target), then the RPC checks (network, bytecode), then the anchor read.
 */
import type { Address } from '../../core/model';
import {
  checkEventRecord,
  checkVerificationTarget,
  classifyAnchor,
  verifyError,
  type Keccak256,
  type VerifyErrorReason,
  type VerifyEventInput,
  type VerifyResult,
  type VerifyTarget,
} from '../../core/events';
import { BASE_SEPOLIA_CHAIN_ID, type ChainConfig } from './config';
import type { ChainErrorCode } from './errors';
import { checkRpcChain, getAnchor, getCode, type ChainRpc } from './publicClient';

export interface VerifyEventDeps {
  readonly rpc: ChainRpc;
  readonly keccak256: Keccak256;
  /** The app's configuration. Null when `VITE_REGISTRY_ADDRESS` is unset or invalid. */
  readonly config: Pick<ChainConfig, 'chainId' | 'contract'> | null;
  /**
   * A contract the user chose explicitly. It replaces the configured one and is reported in the
   * result (`contractSource: 'override'`) so the UI can display it. Never applied silently.
   */
  readonly contractOverride?: Address;
}

const REASON_BY_CODE: Readonly<Record<ChainErrorCode, VerifyErrorReason>> = {
  address_unset: 'not_configured',
  address_invalid: 'not_configured',
  rpc_url_invalid: 'rpc_error',
  no_code: 'no_code',
  wrong_chain: 'rpc_wrong_chain',
  rpc_error: 'rpc_error',
  rpc_timeout: 'rpc_timeout',
  contract_revert: 'contract_revert',
  abi_decode: 'abi_decode',
};

export async function verifyEvent(
  input: VerifyEventInput,
  deps: VerifyEventDeps,
): Promise<VerifyResult> {
  const record = checkEventRecord(input, deps.keccak256);
  if (record) return record;

  let target: VerifyTarget;
  let source: 'config' | 'override';
  if (deps.contractOverride !== undefined) {
    target = { chainId: BASE_SEPOLIA_CHAIN_ID, contract: deps.contractOverride };
    source = 'override';
  } else if (deps.config !== null) {
    target = deps.config;
    source = 'config';
  } else {
    return verifyError(input, 'not_configured');
  }
  const wrongTarget = checkVerificationTarget(input, target);
  if (wrongTarget) return wrongTarget;

  const chain = await checkRpcChain(deps.rpc);
  if (!chain.ok) return verifyError(input, REASON_BY_CODE[chain.error.code]);
  const code = await getCode(deps.rpc, target.contract);
  if (!code.ok) return verifyError(input, REASON_BY_CODE[code.error.code]);

  const read = await getAnchor(deps.rpc, {
    contract: target.contract,
    submitter: input.submitter as Address,
    eventHash: input.eventHash as `0x${string}`,
  });
  if (!read.ok) return verifyError(input, REASON_BY_CODE[read.error.code]);
  return classifyAnchor(input, read.value, source);
}
