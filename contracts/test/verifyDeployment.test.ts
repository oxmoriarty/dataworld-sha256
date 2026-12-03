import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { artifacts, network } from 'hardhat';
import { getAddress, type Hex } from 'viem';
import ProvenanceRegistryModule from '../ignition/modules/ProvenanceRegistry.ts';
import { loadArtifact } from '../scripts/verify-deployment.ts';
import {
  BASE_SEPOLIA_CHAIN_ID,
  compareRuntimeCode,
  metadataTrailerLength,
  verifyDeployment,
  zeroImmutables,
  type ChainReader,
  type RegistryArtifact,
} from '../scripts/lib/verifyDeployment.ts';

const HASH = `0x${'01'.repeat(32)}` as const;
const LOCAL_CHAIN_ID = 31337;

async function setup() {
  const connection = await network.create({ network: 'hardhatOp', chainType: 'op' });
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const [deployer] = await viem.getWalletClients();
  assert.ok(deployer);
  const built = await artifacts.readArtifact('ProvenanceRegistry');
  const txHash = await deployer.deployContract({
    abi: built.abi,
    bytecode: built.bytecode as Hex,
  });
  const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
  assert.ok(receipt.contractAddress);
  const { artifact, compiler } = loadArtifact();
  const client = publicClient as unknown as ChainReader;
  const verify = (over: Partial<Parameters<typeof verifyDeployment>[0]> = {}) =>
    verifyDeployment({
      client,
      address: receipt.contractAddress as string,
      transactionHash: txHash,
      expectedChainId: LOCAL_CHAIN_ID,
      artifact,
      compiler,
      ...over,
    });
  return {
    connection,
    viem,
    publicClient,
    deployer,
    txHash,
    address: receipt.contractAddress,
    artifact,
    verify,
  };
}

function failed(report: { checks: { name: string; ok: boolean }[] }): string[] {
  return report.checks.filter((c) => !c.ok).map((c) => c.name);
}

describe('verifyDeployment against a local deployment', () => {
  it('passes every check for a genuine deployment and reports the verified values', async () => {
    const { verify, deployer, address, txHash, publicClient } = await setup();
    const report = await verify();
    assert.deepEqual(failed(report), []);
    assert.equal(report.ok, true);
    const d = report.deployment;
    assert.ok(d);
    assert.equal(d.address, getAddress(address));
    assert.equal(d.transactionHash, txHash);
    assert.equal(d.deployer, getAddress(deployer.account.address));
    assert.equal(d.chainId, LOCAL_CHAIN_ID);
    assert.equal(d.compiler?.version.startsWith('0.8.34'), true);
    assert.equal(d.compiler?.evmVersion, 'cancun');
    assert.equal(d.compiler?.optimizer?.runs, 200);
    const block = await publicClient.getBlock({ blockHash: d.blockHash });
    assert.equal(d.blockTimestamp, String(block.timestamp));
    assert.equal(d.date, new Date(Number(block.timestamp) * 1000).toISOString());
    assert.deepEqual(
      report.checks.map((c) => c.name),
      [
        'input_address_format',
        'input_transaction_hash_format',
        'chain_id',
        'transaction_exists',
        'transaction_is_contract_creation',
        'creation_input_matches_artifact',
        'receipt_status_success',
        'receipt_transaction_hash_matches',
        'receipt_contract_address_matches',
        'code_non_empty',
        'runtime_bytecode_matches_artifact',
      ],
    );
  });

  it('rejects the wrong chain id (default expectation is Base Sepolia, 84532)', async () => {
    const { verify } = await setup();
    assert.equal(BASE_SEPOLIA_CHAIN_ID, 84532);
    const report = await verify({ expectedChainId: BASE_SEPOLIA_CHAIN_ID });
    assert.equal(report.ok, false);
    assert.deepEqual(failed(report), ['chain_id']);
    assert.equal(report.deployment, null);
  });

  it('rejects an address that is not the created contract', async () => {
    const { verify, deployer } = await setup();
    const report = await verify({ address: deployer.account.address });
    assert.equal(report.ok, false);
    assert.deepEqual(failed(report), [
      'receipt_contract_address_matches',
      'code_non_empty',
      'runtime_bytecode_matches_artifact',
    ]);
  });

  it('rejects an unknown transaction hash', async () => {
    const { verify } = await setup();
    const report = await verify({ transactionHash: `0x${'ab'.repeat(32)}` });
    assert.equal(report.ok, false);
    assert.ok(failed(report).includes('transaction_exists'));
    assert.ok(failed(report).includes('receipt_status_success'));
  });

  it('rejects a receipt whose transaction hash is not the requested hash', async () => {
    const { verify, publicClient } = await setup();
    const other = `0x${'cd'.repeat(32)}` as Hex;
    const lying = {
      getChainId: () => publicClient.getChainId(),
      getTransaction: (a: { hash: Hex }) => publicClient.getTransaction(a),
      getCode: (a: { address: Hex }) => publicClient.getCode(a),
      getBlock: (a: { blockHash: Hex }) => publicClient.getBlock(a),
      getTransactionReceipt: async (a: { hash: Hex }) => ({
        ...(await publicClient.getTransactionReceipt(a)),
        transactionHash: other,
      }),
    } as unknown as ChainReader;
    const report = await verify({ client: lying });
    assert.equal(report.ok, false);
    assert.deepEqual(failed(report), ['receipt_transaction_hash_matches']);
    assert.equal(report.deployment, null);
  });

  it('rejects a transaction that is not a contract creation', async () => {
    const { verify, viem, address } = await setup();
    const registry = await viem.getContractAt('ProvenanceRegistry', address as Hex);
    const anchorTx = await registry.write.anchor([HASH]);
    const report = await verify({ transactionHash: anchorTx });
    assert.equal(report.ok, false);
    assert.ok(failed(report).includes('transaction_is_contract_creation'));
    assert.ok(failed(report).includes('creation_input_matches_artifact'));
    assert.ok(failed(report).includes('receipt_contract_address_matches'));
  });

  it('rejects malformed input without calling the chain', async () => {
    const { verify } = await setup();
    const report = await verify({ address: '0x1234', transactionHash: 'nope' });
    assert.equal(report.ok, false);
    assert.deepEqual(failed(report), ['input_address_format', 'input_transaction_hash_format']);
  });

  it('rejects runtime code that differs from the artifact', async () => {
    const { verify, artifact } = await setup();
    // Flip one byte of executable code (well before the metadata trailer).
    const code = artifact.deployedBytecode;
    const flipped = `${code.slice(0, 20)}${code[20] === '0' ? '1' : '0'}${code.slice(21)}` as Hex;
    const report = await verify({ artifact: { ...artifact, deployedBytecode: flipped } });
    assert.equal(report.ok, false);
    assert.ok(failed(report).includes('runtime_bytecode_matches_artifact'));
  });

  it('accepts a rebuilt artifact that differs only in the metadata trailer', async () => {
    const { verify, artifact } = await setup();
    const trailer = metadataTrailerLength(
      Uint8Array.from(Buffer.from(artifact.deployedBytecode.slice(2), 'hex')),
    );
    assert.ok(trailer > 2);
    // Change one hex digit inside the CBOR payload (not its map header or 2-byte length suffix).
    const at = artifact.deployedBytecode.length - 4 - 10;
    const digit = artifact.deployedBytecode[at] === '0' ? '1' : '0';
    const altered =
      `${artifact.deployedBytecode.slice(0, at)}${digit}${artifact.deployedBytecode.slice(at + 1)}` as Hex;
    const report = await verify({ artifact: { ...artifact, deployedBytecode: altered } });
    assert.equal(report.ok, true);
    assert.equal(report.deployment?.metadataIdentical, false);
    const runtime = report.checks.find((c) => c.name === 'runtime_bytecode_matches_artifact');
    assert.match(runtime?.detail ?? '', /metadata trailer/);
  });

  it('verifies a deployment made with the Ignition module (local dry run)', async () => {
    const connection = await network.create({ network: 'hardhatOp', chainType: 'op' });
    const { registry } = await connection.ignition.deploy(ProvenanceRegistryModule);
    const publicClient = await connection.viem.getPublicClient();
    // Find the creation transaction of the Ignition-deployed contract.
    const latest = await publicClient.getBlockNumber();
    let txHash: Hex | undefined;
    for (let n = 0n; n <= latest && !txHash; n++) {
      const block = await publicClient.getBlock({ blockNumber: n, includeTransactions: true });
      for (const tx of block.transactions) {
        const receipt = await publicClient.getTransactionReceipt({ hash: tx.hash });
        if (receipt.contractAddress?.toLowerCase() === registry.address.toLowerCase()) {
          txHash = tx.hash;
        }
      }
    }
    assert.ok(txHash, 'creation transaction found');
    const { artifact, compiler } = loadArtifact();
    const report = await verifyDeployment({
      client: publicClient as unknown as ChainReader,
      address: registry.address,
      transactionHash: txHash,
      expectedChainId: LOCAL_CHAIN_ID,
      artifact,
      compiler,
    });
    assert.deepEqual(failed(report), []);
    assert.equal(report.ok, true);
    // The deployed contract works.
    await registry.write.anchor([HASH]);
    const [deployer] = await connection.viem.getWalletClients();
    assert.ok(deployer);
    assert.deepEqual(await registry.read.getAnchor([deployer.account.address, HASH]), [
      true,
      (await publicClient.getBlock()).timestamp,
    ]);
  });
});

describe('compareRuntimeCode helpers', () => {
  const base: RegistryArtifact = {
    abi: [],
    bytecode: '0x00',
    // body (6 bytes) + CBOR trailer: a1 01 02 (map of 1) + length 0x0003
    deployedBytecode: '0x600160020000a101020003',
    immutableReferences: {},
  };

  it('finds the metadata trailer from its length suffix', () => {
    assert.equal(
      metadataTrailerLength(Uint8Array.from([0x60, 0x01, 0xa1, 0x01, 0x02, 0x00, 0x03])),
      5,
    );
    assert.equal(metadataTrailerLength(Uint8Array.from([0x60, 0x01])), 0);
    assert.equal(metadataTrailerLength(Uint8Array.from([0x01, 0x02, 0x03, 0x00, 0x03])), 0);
  });

  it('zeroes immutable ranges', () => {
    const out = zeroImmutables(Uint8Array.from([1, 2, 3, 4, 5]), {
      '7': [{ start: 1, length: 2 }],
    });
    assert.deepEqual([...out], [1, 0, 0, 4, 5]);
  });

  it('accepts differing immutable values and rejects other differences', () => {
    const artifact: RegistryArtifact = {
      ...base,
      deployedBytecode: '0x6001aaaa6002a101020003',
      immutableReferences: { '1': [{ start: 2, length: 2 }] },
    };
    assert.equal(compareRuntimeCode('0x6001bbbb6002a101020003', artifact).matches, true);
    assert.equal(compareRuntimeCode('0x6001bbbb6003a101020003', artifact).matches, false);
  });

  it('fails when the artifact has unlinked libraries', () => {
    const artifact: RegistryArtifact = { ...base, deployedLinkReferences: { lib: {} } };
    assert.equal(compareRuntimeCode(base.deployedBytecode, artifact).matches, false);
  });
});
