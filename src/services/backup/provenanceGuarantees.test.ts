import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { viemKeccak256 } from '../../adapters/chain/keccak';
import type { ChainRpc } from '../../adapters/chain/publicClient';
import { verifyEvent } from '../../adapters/chain/verifyEvent';
import { createInMemoryRepositories } from '../../adapters/memory/memoryRepositories';
import {
  backupToJson,
  buildBackup,
  checkBackupIntegrity,
  parseBackup,
  planRestore,
  type BackupFile,
} from '../../core/backup';
import {
  deriveStatus,
  previousCheckLabel,
  statusLabel,
  type VerifyEventInput,
} from '../../core/events';
import type { AnchorTx, ProvenanceEvent, VerificationCheck } from '../../core/model/types';
import { parseVerificationBundle } from '../../core/verifier';
import { sampleInput, sha256 } from '../../testing/backupFixtures';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../../testing/eventFixtures';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { bundleFromBackupEvent } from './bundleFromBackup';
import { runRestore } from './restore';

const CONTRACT = '0x1234567890abcdef1234567890abcdef12345678';
const SUBMITTER = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';

const tx = (over: Partial<AnchorTx> = {}): AnchorTx => ({
  id: 'tx-1',
  txHash: `0x${'3'.repeat(64)}`,
  chainId: 84532,
  contract: CONTRACT,
  submitter: SUBMITTER,
  submittedAt: 1_700_000_100,
  receipt: 'success',
  blockNumber: '123',
  ...over,
});
const check = (over: Partial<VerificationCheck> = {}): VerificationCheck => ({
  id: 'check-1',
  checkedAt: 1_700_000_300,
  chainId: 84532,
  contract: CONTRACT,
  submitter: SUBMITTER,
  blockNumber: '124',
  result: 'match',
  onchainTimestamp: '1700000100',
  ...over,
});

/** An event with a real hash that was anchored, confirmed and verified before it was exported. */
const verifiedEvent = (): ProvenanceEvent => ({
  id: 'event-1',
  type: 'entity_state_change',
  worldId: 'world-1',
  entityKey: 'a',
  schemaVersion: 1,
  canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
  salt: FIXTURE_SALT,
  eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  createdAt: 1_700_000_000,
  transactions: [tx()],
  verifications: [check()],
});

async function backupWith(events: readonly ProvenanceEvent[]): Promise<BackupFile> {
  const built = await buildBackup({ ...sampleInput(), events }, sha256);
  if (!built.ok) throw new Error(JSON.stringify(built.error.issues));
  // Through the importer's parser, as a file read on another machine.
  const parsed = await parseBackup(backupToJson(built.value), sha256);
  if (!parsed.ok) throw new Error('parse');
  return parsed.value;
}

function planOf(file: BackupFile) {
  const integrity = checkBackupIntegrity(file, referenceKeccak256);
  if (!integrity.ok) throw new Error('integrity');
  let n = 0;
  const plan = planRestore(file, integrity.value, () => `new-${String(++n)}`);
  if (!plan.ok) throw new Error('plan');
  return plan.value;
}

function chain(overrides: Partial<ChainRpc> = {}): ChainRpc {
  return {
    getChainId: () => Promise.resolve(84532),
    getCode: () => Promise.resolve('0x6080'),
    getBlockNumber: () => Promise.resolve(777n),
    readAnchor: () => Promise.resolve([true, 1_700_000_100n]),
    ...overrides,
  };
}

const inputOf = (e: ProvenanceEvent, t: AnchorTx): VerifyEventInput => ({
  canonicalJson: e.canonicalJson,
  salt: e.salt,
  eventHash: e.eventHash,
  eventType: e.type,
  submitter: t.submitter,
  chainId: t.chainId,
  contract: t.contract,
});

describe('a bundle taken from a backup', () => {
  it('verifies against a mocked chain with no other state', async () => {
    const file = await backupWith([verifiedEvent()]);
    const event = file.provenance[0];
    if (!event) throw new Error('event');
    const bundleFile = bundleFromBackupEvent(event);
    if (!bundleFile.ok) throw new Error('bundle');
    // Nothing of the world, the account or the backup comes along.
    for (const word of ['world-1', 'event-1', 'Backup world', 'checksum']) {
      expect(bundleFile.value.text).not.toContain(word);
    }
    const bundle = parseVerificationBundle(bundleFile.value.text);
    if (!bundle.ok) throw new Error('parse bundle');

    const readAnchor = vi.fn(() => Promise.resolve([true, 1_700_000_100n]));
    const result = await verifyEvent(
      {
        canonicalJson: bundle.value.canonicalJson,
        salt: bundle.value.salt,
        eventHash: bundle.value.eventHash,
        eventType: bundle.value.eventType,
        submitter: bundle.value.submitter,
        chainId: bundle.value.chainId,
        contract: bundle.value.contract,
      },
      {
        rpc: chain({ readAnchor }),
        keccak256: viemKeccak256,
        config: { chainId: 84532, contract: CONTRACT },
      },
    );
    expect(result.result).toBe('match');
    expect(readAnchor).toHaveBeenCalledTimes(1);
    expect(readAnchor).toHaveBeenCalledWith(
      expect.objectContaining({
        submitter: SUBMITTER,
        eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
      }),
    );
  });

  it('reports a mismatch when the chain holds no such anchor', async () => {
    const file = await backupWith([verifiedEvent()]);
    const bundle = bundleFromBackupEvent(file.provenance[0] as never);
    if (!bundle.ok) throw new Error('bundle');
    const parsed = parseVerificationBundle(bundle.value.text);
    if (!parsed.ok) throw new Error('parse');
    const result = await verifyEvent(
      { ...parsed.value, eventType: parsed.value.eventType },
      {
        rpc: chain({ readAnchor: () => Promise.resolve([false, 0n]) }),
        keccak256: viemKeccak256,
        config: { chainId: 84532, contract: CONTRACT },
      },
    );
    expect(result.result).toBe('not_found');
  });

  it('has no bundle for an event that was never submitted', async () => {
    const file = await backupWith([{ ...verifiedEvent(), transactions: [], verifications: [] }]);
    expect(bundleFromBackupEvent(file.provenance[0] as never).ok).toBe(false);
  });
});

describe('restored provenance never claims on-chain state', () => {
  it('caps the status at submitted, though the record was verified before the export', async () => {
    const original = verifiedEvent();
    expect(deriveStatus(original).status).toBe('verified');
    const plan = planOf(await backupWith([original]));
    const planned = plan.events[0];
    if (!planned) throw new Error('planned');
    const derived = deriveStatus(planned);
    expect(derived.status).toBe('submitted');
    expect(derived.txStatus).toBe('submitted');
    expect(statusLabel(derived)).toBe('Submitted');
    expect(derived.check).toBeNull();
  });

  it('keeps earlier checks as history, labelled as from the backup, never as Verified', async () => {
    const plan = planOf(await backupWith([verifiedEvent()]));
    const planned = plan.events[0];
    if (!planned) throw new Error('planned');
    const derived = deriveStatus(planned);
    expect(derived.history).toHaveLength(1);
    const earlier = derived.history[0];
    if (!earlier) throw new Error('history');
    const label = previousCheckLabel(earlier, '2023-11-14 UTC');
    expect(label).toBe('Previously verified on 2023-11-14 UTC (from backup)');
    expect(label).not.toMatch(/^Verified/);
    expect(statusLabel(derived)).not.toBe('Verified');
    const failed = previousCheckLabel(check({ result: 'mismatch' }), '2023-11-14 UTC');
    expect(failed).toBe('Previously checked on 2023-11-14 UTC (from backup): mismatch');
  });

  it('forces every transaction to pending and every check to restored, whatever the file says', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('pending', 'success', 'reverted', 'dropped'), {
          minLength: 0,
          maxLength: 4,
        }),
        fc.array(fc.constantFrom('match', 'mismatch', 'not_found'), { maxLength: 4 }),
        (receipts, results) => {
          const event: ProvenanceEvent = {
            ...verifiedEvent(),
            transactions: receipts.map((receipt, i) =>
              tx({ id: `t${String(i)}`, txHash: `0x${String(i).repeat(64)}`, receipt }),
            ),
            verifications: results.map((result, i) => check({ id: `c${String(i)}`, result })),
          };
          return backupWith([event]).then((file) => {
            const planned = planOf(file).events[0];
            if (!planned) return false;
            const derived = deriveStatus(planned);
            return (
              planned.transactions.every((t) => t.restored === true && t.receipt === 'pending') &&
              planned.verifications.every((c) => c.restored === true) &&
              derived.status !== 'verified' &&
              derived.status !== 'confirmed' &&
              derived.status !== 'failed'
            );
          });
        },
      ),
      { numRuns: 25 },
    );
  });

  it('makes no network call and stores nothing but restored facts', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const repos = createInMemoryRepositories();
      const plan = planOf(await backupWith([verifiedEvent()]));
      const outcome = await runRestore(repos, plan);
      expect(outcome.ok).toBe(true);
      const listed = await repos.provenance.listEvents();
      if (!listed.ok) throw new Error('list');
      for (const event of listed.value.events) {
        expect(deriveStatus(event).status).toBe('submitted');
        expect(
          event.transactions.every((t) => t.restored === true && t.receipt === 'pending'),
        ).toBe(true);
        expect(event.verifications.every((c) => c.restored === true)).toBe(true);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('verification after a restore', () => {
  it('reads the contract, and only that read can make the record verified', async () => {
    const repos = createInMemoryRepositories();
    const outcome = await runRestore(repos, planOf(await backupWith([verifiedEvent()])));
    if (!outcome.ok) throw new Error('restore');
    const listed = await repos.provenance.listEvents();
    if (!listed.ok) throw new Error('list');
    const restored = listed.value.events[0];
    const restoredTx = restored?.transactions[0];
    if (!restored || !restoredTx) throw new Error('restored event');
    expect(deriveStatus(restored).status).toBe('submitted');

    const readAnchor = vi.fn(() => Promise.resolve([true, 1_700_000_100n]));
    const result = await verifyEvent(inputOf(restored, restoredTx), {
      rpc: chain({ readAnchor }),
      keccak256: viemKeccak256,
      config: { chainId: 84532, contract: CONTRACT },
    });
    // The contract was asked, for this submitter and this hash.
    expect(readAnchor).toHaveBeenCalledTimes(1);
    expect(readAnchor).toHaveBeenCalledWith(
      expect.objectContaining({ submitter: SUBMITTER, eventHash: restored.eventHash }),
    );
    expect(result.result).toBe('match');

    // The check made here is recorded as current (not restored) and is the only way to 'verified'.
    if (result.result !== 'match') throw new Error('match');
    const recorded = await repos.provenance.addVerification(restored.id, {
      id: 'fresh-check',
      checkedAt: 1_800_000_000,
      chainId: 84532,
      contract: CONTRACT,
      submitter: SUBMITTER,
      blockNumber: result.blockNumber,
      result: 'match',
    });
    expect(recorded.ok).toBe(true);
    const after = await repos.provenance.getEvent(restored.id);
    if (!after.ok) throw new Error('get');
    const derived = deriveStatus(after.value);
    expect(derived.status).toBe('verified');
    expect(derived.history).toHaveLength(1);
  });
});
