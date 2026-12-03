import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { encodeFunctionData, getAddress, toHex, zeroAddress, zeroHash, type Hex } from 'viem';

/** Predeploy that exists on OP Stack chains only (L1Block). */
const OP_L1_BLOCK_PREDEPLOY = '0x4200000000000000000000000000000000000015';

const HASH_A = toHex(1n, { size: 32 });
const HASH_B = toHex(2n, { size: 32 });

/** A fresh simulated OP Stack chain with a newly deployed registry for every test. */
async function setup() {
  const connection = await network.create({ network: 'hardhatOp', chainType: 'op' });
  const { viem } = connection;
  const registry = await viem.deployContract('ProvenanceRegistry');
  const publicClient = await viem.getPublicClient();
  const [alice, bob] = await viem.getWalletClients();
  assert.ok(alice && bob, 'two funded accounts are required');
  const asAlice = await viem.getContractAt('ProvenanceRegistry', registry.address, {
    client: { wallet: alice },
  });
  const asBob = await viem.getContractAt('ProvenanceRegistry', registry.address, {
    client: { wallet: bob },
  });
  return { connection, viem, registry, publicClient, alice, bob, asAlice, asBob };
}

/** Hardhat's revert reason for a call that matches no function and the contract has no fallback. */
const NO_FALLBACK = /function selector was not recognized and there's no fallback/;
/** Hardhat's revert reason for value sent to a non-payable function. */
const NOT_PAYABLE = /non-payable function was called with value/;

describe('ProvenanceRegistry', () => {
  it('runs on a simulated network of chain type op (R-11.1 AC6)', async () => {
    const { connection, publicClient } = await setup();
    assert.equal(connection.networkConfig.chainType, 'op');
    const code = await publicClient.getCode({ address: OP_L1_BLOCK_PREDEPLOY });
    assert.ok(code && code !== '0x', 'OP Stack L1Block predeploy is present');
  });

  it('anchors a hash and emits EventAnchored with the right arguments', async () => {
    const { viem, registry, publicClient, alice, asAlice } = await setup();
    const txHash = await asAlice.write.anchor([HASH_A]);
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
    const block = await publicClient.getBlock({ blockHash: receipt.blockHash });

    await viem.assertions.emitWithArgs(txHash, registry, 'EventAnchored', [
      getAddress(alice.account.address),
      HASH_A,
      block.timestamp,
    ]);

    const [exists, timestamp] = await registry.read.getAnchor([alice.account.address, HASH_A]);
    assert.equal(exists, true);
    assert.equal(timestamp, block.timestamp);
  });

  it('stores the block timestamp of the including block', async () => {
    const { registry, publicClient, alice, asAlice, connection } = await setup();
    // Advance time so a wrong value (for example the deploy block time) would be detected.
    await connection.networkHelpers.time.increase(3600);
    const txHash = await asAlice.write.anchor([HASH_B]);
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
    const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
    const [, timestamp] = await registry.read.getAnchor([alice.account.address, HASH_B]);
    assert.equal(timestamp, block.timestamp);
    assert.ok(timestamp > 0n);
  });

  it('returns (false, 0) for an unknown anchor', async () => {
    const { registry, alice, bob } = await setup();
    assert.deepEqual(await registry.read.getAnchor([alice.account.address, HASH_A]), [false, 0n]);
    assert.deepEqual(await registry.read.getAnchor([zeroAddress, zeroHash]), [false, 0n]);
    assert.deepEqual(await registry.read.getAnchor([bob.account.address, HASH_B]), [false, 0n]);
  });

  it('reverts a duplicate by the same sender with AlreadyAnchored and keeps the first timestamp', async () => {
    const { viem, registry, alice, asAlice, connection } = await setup();
    await asAlice.write.anchor([HASH_A]);
    const [, first] = await registry.read.getAnchor([alice.account.address, HASH_A]);

    await connection.networkHelpers.time.increase(60);
    await viem.assertions.revertWithCustomErrorWithArgs(
      asAlice.write.anchor([HASH_A]),
      registry,
      'AlreadyAnchored',
      [getAddress(alice.account.address), HASH_A],
    );

    const [exists, after] = await registry.read.getAnchor([alice.account.address, HASH_A]);
    assert.equal(exists, true);
    assert.equal(after, first);
  });

  it('lets a different sender anchor the same hash independently', async () => {
    const { viem, registry, alice, bob, asAlice, asBob, connection } = await setup();
    await asAlice.write.anchor([HASH_A]);
    await connection.networkHelpers.time.increase(60);
    const txHash = await asBob.write.anchor([HASH_A]);
    await viem.assertions.emit(txHash, registry, 'EventAnchored');

    const [aliceExists, aliceTime] = await registry.read.getAnchor([alice.account.address, HASH_A]);
    const [bobExists, bobTime] = await registry.read.getAnchor([bob.account.address, HASH_A]);
    assert.equal(aliceExists, true);
    assert.equal(bobExists, true);
    assert.ok(bobTime > aliceTime, 'each sender has its own timestamp');
  });

  it('is not front-runnable: another account anchoring the same hash first does not block the honest sender', async () => {
    const { viem, registry, publicClient, alice, bob, asAlice, asBob } = await setup();
    // The attacker (bob) sees alice's pending hash and anchors it first.
    await asBob.write.anchor([HASH_A]);
    // Alice's anchor still succeeds, emits her own event and records her own entry.
    const txHash = await asAlice.write.anchor([HASH_A]);
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
    const block = await publicClient.getBlock({ blockHash: receipt.blockHash });
    await viem.assertions.emitWithArgs(txHash, registry, 'EventAnchored', [
      getAddress(alice.account.address),
      HASH_A,
      block.timestamp,
    ]);
    assert.deepEqual(await registry.read.getAnchor([alice.account.address, HASH_A]), [
      true,
      block.timestamp,
    ]);
    // Bob's earlier entry is unchanged and belongs to bob only.
    const [bobExists] = await registry.read.getAnchor([bob.account.address, HASH_A]);
    assert.equal(bobExists, true);
  });

  it('reverts the zero hash with ZeroHash', async () => {
    const { viem, registry, alice, asAlice } = await setup();
    await viem.assertions.revertWithCustomError(
      asAlice.write.anchor([zeroHash]),
      registry,
      'ZeroHash',
    );
    assert.deepEqual(await registry.read.getAnchor([alice.account.address, zeroHash]), [false, 0n]);
  });

  it('rejects a plain ETH transfer (no receive or fallback function)', async () => {
    const { registry, publicClient, alice } = await setup();
    await assert.rejects(alice.sendTransaction({ to: registry.address, value: 1n }), NO_FALLBACK);
    // Calldata that matches no function also reverts (no fallback), with and without value.
    await assert.rejects(
      alice.sendTransaction({ to: registry.address, data: '0xdeadbeef' }),
      NO_FALLBACK,
    );
    await assert.rejects(
      alice.sendTransaction({ to: registry.address, data: '0xdeadbeef', value: 1n }),
      NO_FALLBACK,
    );
    assert.equal(await publicClient.getBalance({ address: registry.address }), 0n);
  });

  it('rejects ETH sent with anchor (not payable)', async () => {
    const { registry, publicClient, alice } = await setup();
    const data: Hex = encodeFunctionData({
      abi: registry.abi,
      functionName: 'anchor',
      args: [HASH_A],
    });
    await assert.rejects(
      alice.sendTransaction({ to: registry.address, data, value: 1n }),
      NOT_PAYABLE,
    );
    assert.equal(await publicClient.getBalance({ address: registry.address }), 0n);
    assert.deepEqual(await registry.read.getAnchor([alice.account.address, HASH_A]), [false, 0n]);
  });

  it('records the gas used by anchor (R-11.1 AC5)', async () => {
    const { publicClient, asAlice } = await setup();
    const first = await publicClient.getTransactionReceipt({
      hash: await asAlice.write.anchor([HASH_A]),
    });
    const second = await publicClient.getTransactionReceipt({
      hash: await asAlice.write.anchor([HASH_B]),
    });
    console.log(`gas report: anchor() first hash ${String(first.gasUsed)} gas`);
    console.log(`gas report: anchor() second hash ${String(second.gasUsed)} gas`);
    assert.equal(first.status, 'success');
    // Generous ceiling: one cold storage write, one event, plus calldata and intrinsic cost.
    assert.ok(first.gasUsed < 100_000n);
  });
});
