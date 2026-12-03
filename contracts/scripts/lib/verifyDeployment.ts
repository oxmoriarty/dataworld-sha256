/**
 * Read-only deployment verification for ProvenanceRegistry (R-11.2 AC3).
 *
 * Uses only read RPC methods (chain id, transaction, receipt, code, block). It never signs or sends
 * anything and needs no key. Every check runs independently so the report always lists them all.
 *
 * Bytecode comparison:
 * - The Solidity compiler appends a CBOR metadata trailer (source hash, compiler version) to the
 *   code. Two builds of the same source with the same settings can differ only there. The trailer
 *   is located from its 2-byte length suffix and excluded from the comparison. If the trailer is
 *   not recognizable, the full code is compared instead.
 * - Immutable values are written into the runtime code at deployment. Ranges listed in the
 *   artifact's `immutableReferences` are zeroed on both sides before comparing. This contract has
 *   no immutables; the handling exists so the check stays correct if one is ever added.
 * - Unlinked libraries (`linkReferences`) are not supported and fail the comparison.
 */
import { getAddress, isAddress, isHash, keccak256, type Address, type Hex } from 'viem';

export const BASE_SEPOLIA_CHAIN_ID = 84532;

/** The artifact fields the check needs (Hardhat 3 `hh3-artifact-1`). */
export interface RegistryArtifact {
  abi: readonly { type: string }[];
  bytecode: Hex;
  deployedBytecode: Hex;
  linkReferences?: Record<string, unknown>;
  deployedLinkReferences?: Record<string, unknown>;
  immutableReferences?: Record<string, readonly { start: number; length: number }[]>;
}

export interface CompilerInfo {
  version: string;
  evmVersion?: string;
  optimizer?: { enabled: boolean; runs: number };
}

/** The read-only chain methods used. Both a viem public client and a test client satisfy it. */
export interface ChainReader {
  getChainId(): Promise<number>;
  getTransaction(args: { hash: Hex }): Promise<{
    hash: Hex;
    from: Address;
    to?: Address | null;
    input: Hex;
    blockNumber?: bigint | null;
  }>;
  getTransactionReceipt(args: { hash: Hex }): Promise<{
    status: 'success' | 'reverted';
    transactionHash: Hex;
    contractAddress?: Address | null;
    blockNumber: bigint;
    blockHash: Hex;
    from: Address;
  }>;
  getCode(args: { address: Address }): Promise<Hex | undefined>;
  getBlock(args: { blockHash: Hex }): Promise<{ timestamp: bigint }>;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface VerifiedDeployment {
  chainId: number;
  address: Address;
  transactionHash: Hex;
  blockNumber: string;
  blockHash: Hex;
  blockTimestamp: string;
  date: string;
  deployer: Address;
  runtimeCodeSize: number;
  runtimeCodeKeccak256: Hex;
  metadataIdentical: boolean;
  compiler: CompilerInfo | null;
}

export interface VerificationReport {
  ok: boolean;
  expectedChainId: number;
  checks: Check[];
  /** Present only when every check passed. */
  deployment: VerifiedDeployment | null;
}

export interface VerifyInput {
  client: ChainReader;
  address: string;
  transactionHash: string;
  expectedChainId: number;
  artifact: RegistryArtifact;
  compiler?: CompilerInfo | null;
}

const HEX = /^0x(?:[0-9a-fA-F]{2})*$/;

function toBytes(hex: string): Uint8Array {
  if (!HEX.test(hex)) throw new Error('not a hex string');
  const out = new Uint8Array((hex.length - 2) / 2);
  for (let i = 0; i < out.length; i++)
    out[i] = Number.parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16);
  return out;
}

/** Length in bytes of the CBOR metadata trailer including its 2-byte length suffix, or 0 if none. */
export function metadataTrailerLength(code: Uint8Array): number {
  if (code.length < 2) return 0;
  const cborLength = ((code[code.length - 2] ?? 0) << 8) | (code[code.length - 1] ?? 0);
  const total = cborLength + 2;
  if (cborLength === 0 || total > code.length) return 0;
  // The solc trailer is a CBOR map: major type 5 (0xa0 to 0xb7).
  const first = code[code.length - total] ?? 0;
  return first >= 0xa0 && first <= 0xb7 ? total : 0;
}

export function zeroImmutables(
  code: Uint8Array,
  refs: Record<string, readonly { start: number; length: number }[]> | undefined,
): Uint8Array {
  const out = code.slice();
  for (const ranges of Object.values(refs ?? {})) {
    for (const { start, length } of ranges) out.fill(0, start, start + length);
  }
  return out;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export interface RuntimeComparison {
  matches: boolean;
  metadataIdentical: boolean;
  detail: string;
}

/** Compares on-chain runtime code with the artifact's `deployedBytecode`. Exported for tests. */
export function compareRuntimeCode(onChain: Hex, artifact: RegistryArtifact): RuntimeComparison {
  if (Object.keys(artifact.deployedLinkReferences ?? {}).length > 0) {
    return { matches: false, metadataIdentical: false, detail: 'artifact has unlinked libraries' };
  }
  const chain = toBytes(onChain);
  const expected = toBytes(artifact.deployedBytecode);
  if (equalBytes(chain, expected)) {
    return { matches: true, metadataIdentical: true, detail: 'runtime code is byte-identical' };
  }
  const chainTrailer = metadataTrailerLength(chain);
  const expectedTrailer = metadataTrailerLength(expected);
  if (chainTrailer === 0 || expectedTrailer === 0) {
    // Without a recognizable trailer a plain difference is a real difference, unless only
    // immutable slots differ.
    const a = zeroImmutables(chain, artifact.immutableReferences);
    const b = zeroImmutables(expected, artifact.immutableReferences);
    const same = equalBytes(a, b);
    return {
      matches: same,
      metadataIdentical: false,
      detail: same
        ? 'runtime code equal apart from immutable values'
        : 'runtime code differs (no metadata trailer to exclude)',
    };
  }
  const a = zeroImmutables(chain, artifact.immutableReferences).subarray(
    0,
    chain.length - chainTrailer,
  );
  const b = zeroImmutables(expected, artifact.immutableReferences).subarray(
    0,
    expected.length - expectedTrailer,
  );
  const same = equalBytes(a, b);
  return {
    matches: same,
    metadataIdentical: false,
    detail: same
      ? 'runtime code equal; only the compiler metadata trailer (and any immutable values) differ'
      : 'runtime code differs from the compiled artifact',
  };
}

/** Creation code in the transaction input must start with the artifact's creation code. */
export function compareCreationInput(
  input: Hex,
  artifact: RegistryArtifact,
): { matches: boolean; constructorArgsBytes: number } {
  const given = toBytes(input);
  const creation = toBytes(artifact.bytecode);
  const trailer = metadataTrailerLength(creation);
  const body = creation.subarray(0, creation.length - trailer);
  const prefixMatches =
    given.length >= creation.length && equalBytes(given.subarray(0, body.length), body);
  return {
    matches: prefixMatches,
    constructorArgsBytes: Math.max(0, given.length - creation.length),
  };
}

function errorText(e: unknown): string {
  const text = e instanceof Error ? (e.message.split('\n')[0] ?? e.name) : 'unknown error';
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

export async function verifyDeployment(input: VerifyInput): Promise<VerificationReport> {
  const { client, artifact, expectedChainId } = input;
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string): boolean => {
    checks.push({ name, ok, detail });
    return ok;
  };

  const addressValid = isAddress(input.address, { strict: false });
  const hashValid = isHash(input.transactionHash);
  add(
    'input_address_format',
    addressValid,
    addressValid ? 'valid address' : 'not a 20-byte hex address',
  );
  add(
    'input_transaction_hash_format',
    hashValid,
    hashValid ? 'valid transaction hash' : 'not a 32-byte hex hash',
  );
  if (!addressValid || !hashValid) return { ok: false, expectedChainId, checks, deployment: null };
  const address = getAddress(input.address);
  const txHash = input.transactionHash.toLowerCase() as Hex;

  let chainId: number | null = null;
  try {
    chainId = await client.getChainId();
    add(
      'chain_id',
      chainId === expectedChainId,
      `RPC reports chain id ${String(chainId)}, expected ${String(expectedChainId)}`,
    );
  } catch (e) {
    add('chain_id', false, `could not read chain id: ${errorText(e)}`);
  }

  let tx: Awaited<ReturnType<ChainReader['getTransaction']>> | null = null;
  try {
    tx = await client.getTransaction({ hash: txHash });
    add(
      'transaction_exists',
      tx.hash.toLowerCase() === txHash,
      `transaction found in block ${String(tx.blockNumber ?? 'pending')}`,
    );
    add(
      'transaction_is_contract_creation',
      tx.to === null || tx.to === undefined,
      tx.to ? `transaction is addressed to ${tx.to}` : 'transaction has no recipient',
    );
    const creation = compareCreationInput(tx.input, artifact);
    add(
      'creation_input_matches_artifact',
      creation.matches,
      creation.matches
        ? `input starts with the artifact creation code (${String(creation.constructorArgsBytes)} constructor argument bytes)`
        : 'transaction input does not start with the artifact creation code',
    );
  } catch (e) {
    add('transaction_exists', false, `transaction not found: ${errorText(e)}`);
  }

  let receipt: Awaited<ReturnType<ChainReader['getTransactionReceipt']>> | null = null;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
    add(
      'receipt_status_success',
      receipt.status === 'success',
      `receipt status is ${receipt.status}`,
    );
    add(
      'receipt_transaction_hash_matches',
      receipt.transactionHash.toLowerCase() === txHash,
      `receipt is for transaction ${receipt.transactionHash}`,
    );
    const created = receipt.contractAddress
      ? receipt.contractAddress.toLowerCase() === address.toLowerCase()
      : false;
    add(
      'receipt_contract_address_matches',
      created,
      receipt.contractAddress
        ? `receipt created ${getAddress(receipt.contractAddress)}`
        : 'receipt has no contract address',
    );
  } catch (e) {
    add('receipt_status_success', false, `receipt not found: ${errorText(e)}`);
  }

  let code: Hex | undefined;
  let runtime: RuntimeComparison | null = null;
  try {
    code = await client.getCode({ address });
    const nonEmpty = code !== undefined && code !== '0x';
    add(
      'code_non_empty',
      nonEmpty,
      nonEmpty
        ? `${String((code?.length ?? 2) / 2 - 1)} bytes of code at the address`
        : 'no code at the address',
    );
    if (nonEmpty && code) {
      runtime = compareRuntimeCode(code, artifact);
      add('runtime_bytecode_matches_artifact', runtime.matches, runtime.detail);
    } else {
      add('runtime_bytecode_matches_artifact', false, 'no code to compare');
    }
  } catch (e) {
    add('code_non_empty', false, `could not read code: ${errorText(e)}`);
  }

  const ok = checks.every((c) => c.ok);
  if (!ok || !receipt || !code || !runtime || !tx || chainId === null) {
    return { ok: false, expectedChainId, checks, deployment: null };
  }
  let timestamp: bigint;
  try {
    timestamp = (await client.getBlock({ blockHash: receipt.blockHash })).timestamp;
  } catch (e) {
    add('block_readable', false, `could not read block: ${errorText(e)}`);
    return { ok: false, expectedChainId, checks, deployment: null };
  }
  return {
    ok: true,
    expectedChainId,
    checks,
    deployment: {
      chainId,
      address,
      transactionHash: txHash,
      blockNumber: String(receipt.blockNumber),
      blockHash: receipt.blockHash,
      blockTimestamp: String(timestamp),
      date: new Date(Number(timestamp) * 1000).toISOString(),
      deployer: getAddress(tx.from),
      runtimeCodeSize: (code.length - 2) / 2,
      runtimeCodeKeccak256: keccak256(code),
      metadataIdentical: runtime.metadataIdentical,
      compiler: input.compiler ?? null,
    },
  };
}
