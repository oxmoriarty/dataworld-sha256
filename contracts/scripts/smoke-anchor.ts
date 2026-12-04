/**
 * Smoke test for a deployed ProvenanceRegistry (P10.5, R-11.2 AC5).
 *
 * Anchors one test hash, reads it back with getAnchor, then shows that a second anchor of the same
 * hash by the same sender reverts with AlreadyAnchored: first as a simulation, then as a real
 * transaction sent with a fixed gas limit, so the revert has a transaction hash on the explorer.
 *
 * Usage (from contracts/, testnet-only key in the environment, never on the command line):
 *   set -a && . ./.env && set +a
 *   node --experimental-strip-types scripts/smoke-anchor.ts --address 0xREGISTRY
 *
 * Prints one JSON document. The key and the RPC URL are never printed (only the RPC host).
 */
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  http,
  keccak256,
  stringToBytes,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { registryAbi } from '../../src/adapters/chain/registryAbi.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const address = arg('address') as Hex | undefined;
if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
  console.error('Usage: --address 0x<registry address>');
  process.exit(2);
}
const key = process.env.BASE_SEPOLIA_PRIVATE_KEY as Hex | undefined;
const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL ?? 'https://sepolia.base.org';
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error('BASE_SEPOLIA_PRIVATE_KEY is not set (see docs/contract-deployment.md).');
  process.exit(2);
}

// Any failure below is reported by name only: a viem error message can contain the full RPC URL,
// which may carry a provider key.
process.on('uncaughtException', (e) => {
  console.error(`Smoke test failed: ${e instanceof Error ? e.name : 'error'}`);
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  console.error(`Smoke test failed: ${e instanceof Error ? e.name : 'error'}`);
  process.exit(1);
});

const account = privateKeyToAccount(key);
const transport = http(rpcUrl);
const pub = createPublicClient({ chain: baseSepolia, transport });
const wallet = createWalletClient({ chain: baseSepolia, transport, account });

const label = arg('label') ?? `dataworld smoke test ${new Date().toISOString()}`;
const eventHash = keccak256(stringToBytes(label));

const before = await pub.readContract({
  address,
  abi: registryAbi,
  functionName: 'getAnchor',
  args: [account.address, eventHash],
});

const { request } = await pub.simulateContract({
  address,
  abi: registryAbi,
  functionName: 'anchor',
  args: [eventHash],
  account,
});
const anchorTx = await wallet.writeContract(request);
const anchorReceipt = await pub.waitForTransactionReceipt({ hash: anchorTx });

const after = await pub.readContract({
  address,
  abi: registryAbi,
  functionName: 'getAnchor',
  args: [account.address, eventHash],
  blockNumber: anchorReceipt.blockNumber,
});
const block = await pub.getBlock({ blockNumber: anchorReceipt.blockNumber });

// Duplicate, simulated: must revert with AlreadyAnchored(sender, hash).
let simulatedError: string | null = null;
try {
  await pub.simulateContract({
    address,
    abi: registryAbi,
    functionName: 'anchor',
    args: [eventHash],
    account,
  });
} catch (e) {
  const data = findRevertData(e);
  simulatedError = data
    ? decodeErrorResult({ abi: registryAbi, data }).errorName
    : 'reverted (no data)';
}

// Duplicate, sent for real with a fixed gas limit so it is mined and reverts on chain.
const duplicateTx = await wallet.writeContract({
  address,
  abi: registryAbi,
  functionName: 'anchor',
  args: [eventHash],
  gas: 100_000n,
});
const duplicateReceipt = await pub.waitForTransactionReceipt({ hash: duplicateTx });

const report = {
  rpcHost: new URL(rpcUrl).host,
  chainId: await pub.getChainId(),
  registry: address,
  submitter: account.address,
  label,
  eventHash,
  before: { exists: before[0], timestamp: String(before[1]) },
  anchor: {
    transactionHash: anchorTx,
    status: anchorReceipt.status,
    blockNumber: String(anchorReceipt.blockNumber),
    gasUsed: String(anchorReceipt.gasUsed),
  },
  readBack: {
    exists: after[0],
    timestamp: String(after[1]),
    blockTimestamp: String(block.timestamp),
    timestampMatchesBlock: after[1] === block.timestamp,
  },
  duplicate: {
    simulatedError,
    transactionHash: duplicateTx,
    status: duplicateReceipt.status,
    blockNumber: String(duplicateReceipt.blockNumber),
  },
  ok:
    !before[0] &&
    anchorReceipt.status === 'success' &&
    after[0] &&
    after[1] === block.timestamp &&
    simulatedError === 'AlreadyAnchored' &&
    duplicateReceipt.status === 'reverted',
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

function findRevertData(e: unknown): Hex | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 10 && cur && typeof cur === 'object'; i++) {
    const data = (cur as { data?: unknown }).data;
    if (typeof data === 'string' && data.startsWith('0x')) return data as Hex;
    if (data && typeof data === 'object' && typeof (data as { data?: unknown }).data === 'string')
      return (data as { data: Hex }).data;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}
