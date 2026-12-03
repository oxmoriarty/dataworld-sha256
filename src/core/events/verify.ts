/**
 * Pure parts of event verification (R-10.1, R-10.2, design 10.6). The chain read lives in
 * `adapters/chain/verifyEvent.ts`; this module recomputes and compares, checks the chain and
 * contract against what the app expects, and decides the final result from an anchor read.
 * Keccak-256 is injected, as everywhere in core.
 *
 * Only `match` can lead to the "verified" status (status.ts). A `match` is a point-in-time fact
 * about one block: the submitter address anchored this exact hash. It says nothing about whether
 * the recorded real-world event happened (R-10.2).
 */
import type { Address } from '../model/types';
import { validateEnvelope } from './envelope';
import { hashCanonicalJson, type Keccak256 } from './hash';
import { parseJsonSafely } from './safeJson';

/** R-10.2. Shown in the result view next to every verification result. */
export const VERIFICATION_MEANING_TEXT =
  'A match shows that this submitter address anchored this exact record hash on Base Sepolia no later than the block time shown, and that the record has not changed since. ' +
  'It does not prove that the content of the record is true, or that the real-world event it describes happened.';

export const HASH_CHANGED_TEXT = 'The record has changed since it was hashed.';

export interface VerifyEventInput {
  readonly canonicalJson: string;
  readonly salt: string;
  /** The hash the record is expected to have, and the one that was anchored. */
  readonly eventHash: string;
  /** When given, must equal the type inside the record. */
  readonly eventType?: string;
  readonly submitter: string;
  readonly chainId: number;
  readonly contract: string;
}

/** Chain and contract the event is checked against: the app's configuration or a shown override. */
export interface VerifyTarget {
  readonly chainId: number;
  readonly contract: Address;
}

export type VerifyErrorReason =
  | 'invalid_input'
  | 'invalid_payload'
  | 'hash_failed'
  | 'not_configured'
  | 'chain_mismatch'
  | 'contract_mismatch'
  | 'rpc_wrong_chain'
  | 'no_code'
  | 'rpc_error'
  | 'rpc_timeout'
  | 'contract_revert'
  | 'abi_decode';

export type VerifyMismatchReason = 'hash_changed' | 'salt_mismatch' | 'type_mismatch';

interface Subject {
  readonly eventHash: string;
  readonly submitter: string;
  readonly contract: string;
  readonly chainId: number;
}

export type VerifyResult =
  | (Subject & {
      readonly result: 'match';
      /** Block time of the anchor, unix seconds, decimal string. */
      readonly onchainTimestamp: string;
      /** The block the read was made against, decimal string. */
      readonly blockNumber: string;
      readonly contractSource: 'config' | 'override';
    })
  | (Subject & {
      readonly result: 'mismatch';
      readonly reason: VerifyMismatchReason;
      readonly message: string;
    })
  | (Subject & {
      readonly result: 'not_found';
      readonly blockNumber: string;
      readonly message: string;
    })
  | (Subject & {
      readonly result: 'error';
      readonly reason: VerifyErrorReason;
      readonly message: string;
    });

export type VerifyOutcome = Extract<VerifyResult, { result: 'match' | 'mismatch' | 'not_found' }>;

const HEX32 = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

const ERROR_MESSAGES: Readonly<Record<VerifyErrorReason, string>> = {
  invalid_input: 'The verification input is not valid.',
  invalid_payload: 'The record is not a Data World event.',
  hash_failed: 'The hash could not be computed in this browser.',
  not_configured:
    'On-chain verification is not available: the registry contract address is not configured.',
  chain_mismatch: 'This record was anchored on a different network than Base Sepolia (84532).',
  contract_mismatch: 'This record names a different registry contract than the one this app uses.',
  rpc_wrong_chain: 'The RPC endpoint is not connected to Base Sepolia (chain id 84532).',
  no_code: 'There is no contract at the registry address on this network.',
  rpc_error: 'The Base Sepolia RPC endpoint could not be reached or returned an error.',
  rpc_timeout: 'The Base Sepolia RPC endpoint did not answer in time.',
  contract_revert: 'The registry contract rejected the read.',
  abi_decode: 'The registry contract returned data this app cannot read.',
};

function subject(input: VerifyEventInput): Subject {
  return {
    eventHash: input.eventHash,
    submitter: input.submitter,
    contract: input.contract,
    chainId: input.chainId,
  };
}

export function verifyError(input: VerifyEventInput, reason: VerifyErrorReason): VerifyResult {
  return { ...subject(input), result: 'error', reason, message: ERROR_MESSAGES[reason] };
}

function mismatch(
  input: VerifyEventInput,
  reason: VerifyMismatchReason,
  message: string,
): VerifyResult {
  return { ...subject(input), result: 'mismatch', reason, message };
}

/**
 * Offline part of verification: input shape, recomputed hash against the expected one, and the
 * record's own salt and type against the stated ones. Returns null when the record is intact.
 * A changed payload and a changed salt both end in `mismatch` (R-10.3 AC1).
 */
export function checkEventRecord(
  input: VerifyEventInput,
  keccak256: Keccak256,
): VerifyResult | null {
  if (
    typeof input.canonicalJson !== 'string' ||
    !HEX32.test(input.salt) ||
    !HEX32.test(input.eventHash) ||
    !ADDRESS.test(input.submitter) ||
    !ADDRESS.test(input.contract) ||
    !Number.isSafeInteger(input.chainId)
  ) {
    return verifyError(input, 'invalid_input');
  }
  const recomputed = hashCanonicalJson(input.canonicalJson, keccak256);
  if (!recomputed.ok) return verifyError(input, 'hash_failed');
  if (recomputed.value !== input.eventHash) {
    return mismatch(input, 'hash_changed', HASH_CHANGED_TEXT);
  }
  // The hash is right, so the text is what was hashed. Its own fields must agree with the stated ones.
  const parsed = parseJsonSafely(input.canonicalJson);
  if (!parsed.ok) return verifyError(input, 'invalid_payload');
  const envelope = validateEnvelope(parsed.value);
  if (!envelope.ok) return verifyError(input, 'invalid_payload');
  if (envelope.value.salt !== input.salt) {
    return mismatch(input, 'salt_mismatch', 'The salt does not belong to this record.');
  }
  if (input.eventType !== undefined && envelope.value.type !== input.eventType) {
    return mismatch(input, 'type_mismatch', 'The event type does not belong to this record.');
  }
  return null;
}

/** The event must name the chain and contract the app checks against (R-10.1 AC1, R-10.3 AC2). */
export function checkVerificationTarget(
  input: VerifyEventInput,
  target: VerifyTarget,
): VerifyResult | null {
  if (input.chainId !== target.chainId) return verifyError(input, 'chain_mismatch');
  if (input.contract !== target.contract) return verifyError(input, 'contract_mismatch');
  return null;
}

/** Final decision from an anchor read. `exists` true gives match, false gives not_found. */
export function classifyAnchor(
  input: VerifyEventInput,
  read: { exists: boolean; timestamp: bigint; blockNumber: bigint },
  contractSource: 'config' | 'override',
): VerifyOutcome {
  const base = subject(input);
  if (!read.exists) {
    return {
      ...base,
      result: 'not_found',
      blockNumber: read.blockNumber.toString(),
      message: 'This submitter has not anchored this hash on this contract.',
    };
  }
  return {
    ...base,
    result: 'match',
    onchainTimestamp: read.timestamp.toString(),
    blockNumber: read.blockNumber.toString(),
    contractSource,
  };
}
