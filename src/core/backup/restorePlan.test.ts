import { describe, expect, it } from 'vitest';
import { computeDatasetHash } from '../events';
import type { ProvenanceEvent } from '../model/types';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { sampleInput, sampleWorld, sha256 } from '../../testing/backupFixtures';
import { eventHashOf } from '../../testing/repository-contract';
import { buildBackup } from './build';
import { checkBackupIntegrity, planRestore } from './restorePlan';

function counter() {
  let n = 0;
  return () => `new-${String(++n)}`;
}

async function fileWith(events: readonly ProvenanceEvent[], datasetHash?: `0x${string}`) {
  const world = sampleWorld();
  const hash = datasetHash ?? computeDatasetHash(world, referenceKeccak256);
  if (typeof hash !== 'string' && !hash.ok) throw new Error('hash');
  const input = sampleInput({
    ...world,
    datasetHash: typeof hash === 'string' ? hash : (hash as { value: `0x${string}` }).value,
  });
  const built = await buildBackup({ ...input, events }, sha256);
  if (!built.ok) throw new Error(JSON.stringify(built.error.issues));
  return built.value;
}

const event = (digit: string, over: Partial<ProvenanceEvent> = {}): ProvenanceEvent => {
  const canonicalJson = `{"n":"${digit}"}`;
  return {
    id: `event-${digit}`,
    type: 'scenario_report',
    worldId: 'world-1',
    schemaVersion: 1,
    canonicalJson,
    salt: `0x${'11'.repeat(32)}`,
    eventHash: eventHashOf(canonicalJson),
    createdAt: 1_700_000_000,
    transactions: [
      {
        id: `tx-${digit}`,
        txHash: `0x${digit.repeat(64)}`,
        chainId: 84532,
        contract: `0x${'b'.repeat(40)}`,
        submitter: `0x${'c'.repeat(40)}`,
        submittedAt: 1_700_000_100,
        receipt: 'success',
        blockNumber: '99',
      },
    ],
    verifications: [
      {
        id: `check-${digit}`,
        checkedAt: 1_700_000_200,
        chainId: 84532,
        contract: `0x${'b'.repeat(40)}`,
        submitter: `0x${'c'.repeat(40)}`,
        blockNumber: '100',
        result: 'match',
      },
    ],
    ...over,
  };
};

describe('checkBackupIntegrity', () => {
  it('reports a matching dataset hash and matching event hashes', async () => {
    const file = await fileWith([event('1'), event('2')]);
    const r = checkBackupIntegrity(file, referenceKeccak256);
    expect(r.ok && r.value.datasetHash.matches).toBe(true);
    expect(r.ok && r.value.eventHashMismatches).toEqual([]);
    expect(r.ok && r.value.datasetMismatchEvents).toEqual([]);
  });

  it('reports a dataset hash that is not the hash of the entities and relationships', async () => {
    const file = await fileWith([event('1')], `0x${'9'.repeat(64)}`);
    const r = checkBackupIntegrity(file, referenceKeccak256);
    expect(r.ok && r.value.datasetHash.matches).toBe(false);
    expect(r.ok && r.value.datasetHash.recorded).toBe(`0x${'9'.repeat(64)}`);
    // The sample payload `{"n":"1"}` names no dataset hash, so it does not match the restored data.
    expect(r.ok && r.value.datasetMismatchEvents).toEqual(['event-1']);
  });

  it('reports events whose hash is not the hash of their content', async () => {
    const file = await fileWith([event('1'), event('2', { eventHash: `0x${'5'.repeat(64)}` })]);
    const r = checkBackupIntegrity(file, referenceKeccak256);
    expect(r.ok && r.value.eventHashMismatches).toEqual(['event-2']);
  });
});

describe('planRestore', () => {
  it('gives every restored record a new id and rewrites the links', async () => {
    const file = await fileWith([event('1')]);
    const integrity = checkBackupIntegrity(file, referenceKeccak256);
    if (!integrity.ok) throw new Error('integrity');
    const plan = planRestore(file, integrity.value, counter());
    if (!plan.ok) throw new Error('plan');
    const p = plan.value;
    const ids = [
      p.world.id,
      ...p.scenarios.map((s) => s.id),
      ...p.results.map((r) => r.id),
      ...p.reports.map((r) => r.id),
      ...p.events.flatMap((e) => [
        e.event.id,
        ...e.transactions.map((t) => t.id),
        ...e.verifications.map((c) => c.id),
      ]),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    for (const original of [
      'world-1',
      'scenario-1',
      'result-1',
      'report-1',
      'event-1',
      'tx-1',
      'check-1',
    ]) {
      expect(ids).not.toContain(original);
    }
    expect(p.scenarios[0]?.worldId).toBe(p.world.id);
    expect(p.results[0]?.worldId).toBe(p.world.id);
    expect(p.results[0]?.scenarioId).toBe(p.scenarios[0]?.id);
    expect(p.reports[0]?.worldId).toBe(p.world.id);
    expect(p.reports[0]?.scenarioResultId).toBe(p.results[0]?.id);
    expect(p.events[0]?.event.worldId).toBe(p.world.id);
  });

  it('keeps keys, payload, salt and hash, and forces every restored fact', async () => {
    const original = event('1');
    const file = await fileWith([original]);
    const integrity = checkBackupIntegrity(file, referenceKeccak256);
    if (!integrity.ok) throw new Error('integrity');
    const plan = planRestore(file, integrity.value, counter());
    if (!plan.ok) throw new Error('plan');
    const planned = plan.value.events[0];
    expect(planned?.event).toMatchObject({
      canonicalJson: original.canonicalJson,
      salt: original.salt,
      eventHash: original.eventHash,
      type: original.type,
    });
    expect(planned?.transactions[0]).toMatchObject({
      txHash: original.transactions[0]?.txHash,
      blockNumber: '99',
      receipt: 'pending',
      restored: true,
    });
    expect(planned?.verifications[0]).toMatchObject({ result: 'match', restored: true });
    expect(plan.value.world.entities).toEqual(file.entities);
    expect(plan.value.world.datasetHash).toBe(integrity.value.datasetHash.recomputed);
  });

  it('leaves out an event whose hash does not match and lists it', async () => {
    const file = await fileWith([event('1'), event('2', { eventHash: `0x${'5'.repeat(64)}` })]);
    const integrity = checkBackupIntegrity(file, referenceKeccak256);
    if (!integrity.ok) throw new Error('integrity');
    const plan = planRestore(file, integrity.value, counter());
    if (!plan.ok) throw new Error('plan');
    expect(plan.value.events.map((e) => e.originalId)).toEqual(['event-1']);
    expect(plan.value.skippedEvents).toEqual([{ originalId: 'event-2', reason: 'hash_mismatch' }]);
  });

  it('fails instead of reusing an id when the id source repeats', async () => {
    const file = await fileWith([event('1')]);
    const integrity = checkBackupIntegrity(file, referenceKeccak256);
    if (!integrity.ok) throw new Error('integrity');
    expect(planRestore(file, integrity.value, () => 'same').ok).toBe(false);
  });
});
