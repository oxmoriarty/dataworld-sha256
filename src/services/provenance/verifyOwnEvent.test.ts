import { describe, expect, it } from 'vitest';
import { verifyEvent } from '../../adapters/chain/verifyEvent';
import type { ChainRpc } from '../../adapters/chain/publicClient';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import { deriveStatus, statusLabel, type VerifyResult } from '../../core/events';
import type { AnchorTx, ProvenanceEvent } from '../../core/model/types';
import { err } from '../../core/result';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { makeWorld } from '../../testing/repository-contract';
import { ACCOUNT, CONTRACT, TX_HASH } from '../../testing/wallet/fakeAnchorChain';
import { createProvenanceRecord } from './createRecord';
import {
  NO_TRANSACTION_TO_VERIFY,
  verificationTarget,
  verifyOwnEvent,
  type VerifyOwnDeps,
} from './verifyOwnEvent';

const NOW = 1_800_000_000;

async function setup(tx?: Partial<AnchorTx>) {
  const repos = createInMemoryRepositories();
  const world = await repos.worlds.createWorld(makeWorld());
  if (!world.ok) throw new Error('world');
  const created = await createProvenanceRecord(
    repos.provenance,
    world.value,
    { type: 'dataset_snapshot' },
    {
      keccak256: referenceKeccak256,
      randomBytes: (n) => new Uint8Array(n).fill(3),
      now: () => NOW - 500,
      newId: () => '00000000-0000-4000-8000-000000000001',
    },
  );
  if (!created.ok) throw new Error('event');
  if (tx !== undefined) {
    const fact: AnchorTx = {
      id: '10000000-0000-4000-8000-000000000001',
      txHash: TX_HASH,
      chainId: 84532,
      contract: CONTRACT,
      submitter: ACCOUNT,
      submittedAt: NOW - 400,
      receipt: 'success',
      blockNumber: '70',
      ...tx,
    };
    await repos.provenance.addTransaction(created.value.id, fact);
  }
  const reload = async (): Promise<ProvenanceEvent> => {
    const r = await repos.provenance.getEvent(created.value.id);
    if (!r.ok) throw new Error('reload');
    return r.value;
  };
  return { repos, reload };
}

const rpc = (anchor: { exists: boolean; timestamp: bigint }): ChainRpc => ({
  getChainId: () => Promise.resolve(84532),
  getCode: () => Promise.resolve('0x6080'),
  getBlockNumber: () => Promise.resolve(900n),
  readAnchor: () => Promise.resolve([anchor.exists, anchor.timestamp]),
});

function deps(
  repository: VerifyOwnDeps['repository'],
  anchor: { exists: boolean; timestamp: bigint },
): VerifyOwnDeps {
  return {
    verify: (input) =>
      verifyEvent(input, {
        rpc: rpc(anchor),
        keccak256: referenceKeccak256,
        config: { chainId: 84532, contract: CONTRACT },
      }),
    repository,
    now: () => NOW,
    newId: () => '20000000-0000-4000-8000-000000000001',
  };
}

describe('verifyOwnEvent', () => {
  it('has nothing to check for a record without a transaction', async () => {
    const t = await setup();
    const out = await verifyOwnEvent(
      deps(t.repos.provenance, { exists: true, timestamp: 5n }),
      await t.reload(),
    );
    expect(out).toEqual({ kind: 'unavailable', message: NO_TRANSACTION_TO_VERIFY });
    expect((await t.reload()).verifications).toEqual([]);
  });

  it('saves a match as a check and the status is derived from it', async () => {
    const t = await setup({});
    const out = await verifyOwnEvent(
      deps(t.repos.provenance, { exists: true, timestamp: 1_799_999_000n }),
      await t.reload(),
    );
    expect(out).toMatchObject({ kind: 'done', saveFailed: false, result: { result: 'match' } });
    const stored = await t.reload();
    expect(stored.verifications).toHaveLength(1);
    expect(stored.verifications[0]).toMatchObject({
      result: 'match',
      blockNumber: '900',
      onchainTimestamp: '1799999000',
      submitter: ACCOUNT,
      contract: CONTRACT,
      chainId: 84532,
      checkedAt: NOW,
      restored: false,
    });
    const derived = deriveStatus(stored);
    expect(derived.status).toBe('verified');
    expect(statusLabel(derived)).toContain('Verified');
  });

  it('saves not_found, which never produces the verified status', async () => {
    const t = await setup({});
    await verifyOwnEvent(
      deps(t.repos.provenance, { exists: false, timestamp: 0n }),
      await t.reload(),
    );
    const stored = await t.reload();
    expect(stored.verifications[0]).toMatchObject({ result: 'not_found', blockNumber: '900' });
    expect(deriveStatus(stored).status).toBe('confirmed');
  });

  it('shows but does not save a result that had no chain read', async () => {
    const t = await setup({});
    const failing: VerifyResult = {
      result: 'error',
      reason: 'rpc_error',
      message: 'The Base Sepolia RPC endpoint could not be reached or returned an error.',
      eventHash: '0x',
      submitter: ACCOUNT,
      contract: CONTRACT,
      chainId: 84532,
    };
    const out = await verifyOwnEvent(
      {
        ...deps(t.repos.provenance, { exists: true, timestamp: 1n }),
        verify: () => Promise.resolve(failing),
      },
      await t.reload(),
    );
    expect(out).toMatchObject({ kind: 'done', check: null, saveFailed: false });
    expect((await t.reload()).verifications).toEqual([]);
  });

  it('does not save a hash mismatch: a changed record has no block to record', async () => {
    const t = await setup({});
    const event = await t.reload();
    const changed = { ...event, canonicalJson: `${event.canonicalJson} ` };
    const out = await verifyOwnEvent(
      deps(t.repos.provenance, { exists: true, timestamp: 1n }),
      changed,
    );
    expect(out).toMatchObject({
      kind: 'done',
      result: { result: 'mismatch', reason: 'hash_changed' },
    });
    expect((await t.reload()).verifications).toEqual([]);
  });

  it('reports a failed save and still returns the result', async () => {
    const t = await setup({});
    const repository: VerifyOwnDeps['repository'] = {
      addVerification: () => Promise.resolve(err({ kind: 'unavailable', message: 'down' })),
    };
    const out = await verifyOwnEvent(
      deps(repository, { exists: true, timestamp: 9n }),
      await t.reload(),
    );
    expect(out).toMatchObject({
      kind: 'done',
      check: null,
      saveFailed: true,
      result: { result: 'match' },
    });
  });

  it('flags a different contract and records nothing', async () => {
    const t = await setup({ contract: `0x${'99'.repeat(20)}` });
    const out = await verifyOwnEvent(
      deps(t.repos.provenance, { exists: true, timestamp: 9n }),
      await t.reload(),
    );
    expect(out).toMatchObject({
      kind: 'done',
      result: { result: 'error', reason: 'contract_mismatch' },
    });
    expect((await t.reload()).verifications).toEqual([]);
  });
});

describe('verificationTarget', () => {
  const base = (over: Partial<AnchorTx>): AnchorTx => ({
    id: 'x',
    txHash: TX_HASH,
    chainId: 84532,
    contract: CONTRACT,
    submitter: ACCOUNT,
    submittedAt: 10,
    receipt: 'success',
    ...over,
  });
  const event = (transactions: AnchorTx[]) => ({ transactions });

  it('is null without transactions', () => {
    expect(verificationTarget(event([]))).toBeNull();
  });

  it('prefers a successful transaction over a later failed one', () => {
    const other = `0x${'44'.repeat(20)}` as const;
    const target = verificationTarget(
      event([
        base({ id: 'a', submitter: ACCOUNT, receipt: 'success', submittedAt: 10 }),
        base({ id: 'b', submitter: other, receipt: 'reverted', submittedAt: 20 }),
      ]),
    );
    expect(target?.submitter).toBe(ACCOUNT);
  });
});
