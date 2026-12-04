import { describe, expect, it } from 'vitest';
import { W1, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase, type FakeSupabase } from '../../testing/fakeSupabase';
import {
  makeEvent,
  makeScenario,
  makeStoredReport,
  makeStoredResult,
  makeTransaction,
  makeVerification,
  makeWorld,
} from '../../testing/repository-contract';
import { TEST_USER } from '../../testing/fakeCloud';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import { handledKinds, pushOperation } from './handlers';
import { OPERATION_KINDS, type OutboxOperation } from './operations';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const S2 = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
const R1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const E1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const E2 = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
const T1 = '99999999-9999-4999-8999-999999999999';
const V1 = '88888888-8888-4888-8888-888888888888';
const F1 = '77777777-7777-4777-8777-777777777777';
const B1 = '66666666-6666-4666-8666-666666666666';

const TABLES = [
  'worlds',
  'entities',
  'relationships',
  'world_layouts',
  'scenarios',
  'scenario_results',
  'impact_reports',
  'provenance_events',
  'anchor_transactions',
  'verification_checks',
  'source_files',
  'world_backups',
] as const;
const snapshot = (b: FakeSupabase): string =>
  JSON.stringify(
    TABLES.map((t) => b.rows(t)),
    (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
  );

const queue = (d: SyncDevice) => d.local.outbox.list();

/**
 * Runs every queued handler twice, in order, and checks that the second run changed nothing in
 * the cloud. Operations are removed afterwards. Returns the kinds that ran.
 */
async function replayTwice(d: SyncDevice, backend: FakeSupabase): Promise<string[]> {
  const kinds: string[] = [];
  for (const op of await queue(d)) {
    const ctx = { op, local: d.local, cloud: d.cloud };
    const first = await pushOperation(ctx, op);
    expect(first, `${op.kind} (first run)`).toEqual({ status: 'done' });
    const once = snapshot(backend);
    const second = await pushOperation(ctx, op);
    expect(second, `${op.kind} (second run)`).toEqual({ status: 'done' });
    expect(snapshot(backend), `${op.kind} changed state when replayed`).toBe(once);
    await d.local.outbox.remove(op.seq);
    kinds.push(op.kind);
  }
  return kinds;
}

async function deviceWithWorld() {
  const backend = createFakeSupabase();
  const d = await createSyncDevice({ backend });
  value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
  await d.runner.run();
  return { backend, d };
}

describe('every kind has a push handler', () => {
  it('covers exactly the closed set', () => {
    expect([...handledKinds()].sort()).toEqual([...OPERATION_KINDS].sort());
  });
});

describe('scenarios, results and reports', () => {
  it('queue in order and replay safely', async () => {
    const { backend, d } = await deviceWithWorld();
    const { scenarios, results, reports } = d.repositories;
    value(await scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(await scenarios.updateScenario(S1, { name: 'Renamed' }, 1));
    value(await results.saveResult(makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 })));
    value(
      await reports.saveReport(makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 })),
    );
    expect((await queue(d)).map((o) => [o.kind, o.baseRevision])).toEqual([
      ['scenario.upsert', undefined],
      ['scenario.upsert', 1],
      ['result.insert', undefined],
      ['report.insert', undefined],
    ]);
    expect(await replayTwice(d, backend)).toEqual([
      'scenario.upsert',
      'scenario.upsert',
      'result.insert',
      'report.insert',
    ]);
    expect(value(await d.cloud.repositories.scenarios.getScenario(S1))).toMatchObject({
      name: 'Renamed',
      revision: 2,
    });
    expect(backend.rows('scenario_results')).toHaveLength(1);
    expect(backend.rows('impact_reports')).toHaveLength(1);
  });

  it('delete a scenario that reached the cloud, and only that one', async () => {
    const { backend, d } = await deviceWithWorld();
    value(await d.repositories.scenarios.createScenario(makeScenario({ id: S2, worldId: W1 })));
    await d.runner.run();
    value(await d.repositories.scenarios.deleteScenario(S2));
    expect((await queue(d)).map((o) => o.kind)).toEqual(['scenario.delete']);
    expect(await replayTwice(d, backend)).toEqual(['scenario.delete']);
    expect(backend.rows('scenarios')).toHaveLength(0);
  });

  it('drop a scenario, its results and its reports that never left the device', async () => {
    const { backend, d } = await deviceWithWorld();
    const { scenarios, results, reports } = d.repositories;
    value(await scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(await results.saveResult(makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 })));
    value(
      await reports.saveReport(makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 })),
    );
    value(await scenarios.deleteScenario(S1));
    expect(await queue(d)).toHaveLength(0);
    await d.runner.run();
    expect(backend.rows('scenarios')).toHaveLength(0);
  });

  it('a stale update is applied once the cloud holds it, and is a conflict when the cloud differs', async () => {
    const { backend, d } = await deviceWithWorld();
    value(await d.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await d.runner.run();
    // Another device renamed the scenario first.
    value(await d.cloud.repositories.scenarios.updateScenario(S1, { name: 'Elsewhere' }, 1));
    value(await d.repositories.scenarios.updateScenario(S1, { name: 'Mine' }, 1));
    const [op] = await queue(d);
    if (!op) throw new Error('no operation');
    const outcome = await pushOperation({ op, local: d.local, cloud: d.cloud }, op);
    expect(outcome).toEqual({ status: 'conflict', reason: 'revision_mismatch' });
    expect(backend.rows('scenarios')[0]?.name).toBe('Elsewhere');
  });
});

describe('layouts', () => {
  it('apply, reset and restore replay without changing the cloud twice', async () => {
    const { backend, d } = await deviceWithWorld();
    const { layouts } = d.repositories;
    value(await layouts.applyLayout(W1, { a: [10, 20] }, 0));
    value(await layouts.applyLayout(W1, { b: [30, 40] }, 1));
    expect(await replayTwice(d, backend)).toEqual(['layout.apply', 'layout.apply']);
    const afterApply = value(await d.cloud.repositories.layouts.getLayout(W1));
    expect(afterApply.positions).toEqual({ a: [10, 20], b: [30, 40] });
    expect(afterApply.revision).toBe(2);

    value(await layouts.restorePreviousLayout(W1, 2));
    expect(await replayTwice(d, backend)).toEqual(['layout.restore_previous']);
    const restored = value(await d.cloud.repositories.layouts.getLayout(W1));
    expect(restored.positions).toEqual({ a: [10, 20] });
    expect(restored.revision).toBe(3);

    value(await layouts.resetLayout(W1, 3));
    expect(await replayTwice(d, backend)).toEqual(['layout.reset']);
    expect(value(await d.cloud.repositories.layouts.getLayout(W1)).positions).toEqual({});
  });

  it('puts this device moves on top of the cloud layout and keeps the nodes it did not move', async () => {
    const { backend, d } = await deviceWithWorld();
    // Another device saved a layout this device has not seen.
    value(await d.cloud.repositories.layouts.applyLayout(W1, { a: [1, 1], c: [9, 9] }, 0));
    value(await d.repositories.layouts.applyLayout(W1, { a: [5, 5], b: [6, 6] }, 0));
    await d.runner.run();
    const merged = value(await d.cloud.repositories.layouts.getLayout(W1));
    expect(merged.positions).toEqual({ a: [5, 5], b: [6, 6], c: [9, 9] });
    expect(merged.previous?.positions).toEqual({ a: [1, 1], c: [9, 9] });
    expect(backend.rows('world_layouts')).toHaveLength(1);
    // The local layout now holds the merged cloud layout.
    const local = value(await d.repositories.layouts.getLayout(W1));
    expect(local.positions).toEqual(merged.positions);
  });

  it('rebases when the revision moves during the push, then reports a layout that keeps changing', async () => {
    const { d } = await deviceWithWorld();
    value(await d.repositories.layouts.applyLayout(W1, { a: [5, 5] }, 0));
    const [op] = await queue(d);
    if (!op) throw new Error('no operation');
    // The cloud layout changes between the read and each write: every attempt is stale.
    const real = d.cloud.repositories.layouts;
    let writes = 0;
    const racing = {
      ...d.cloud,
      repositories: {
        ...d.cloud.repositories,
        layouts: {
          ...real,
          applyLayout: async (w: string, moves: never, rev: number) => {
            writes += 1;
            value(await real.applyLayout(w, { c: [writes, writes] }, rev));
            return real.applyLayout(w, moves, rev);
          },
        },
      },
    };
    const outcome = await pushOperation({ op, local: d.local, cloud: racing }, op);
    expect(outcome).toEqual({ status: 'failed', reason: 'layout_changed_elsewhere' });
    expect(writes).toBe(3);
    // Nothing is lost: the operation is still the caller's to keep.
    expect(await queue(d)).toHaveLength(1);
  });
});

describe('provenance records', () => {
  it('events, transactions, receipts and checks queue in order and replay safely', async () => {
    const { backend, d } = await deviceWithWorld();
    const { provenance } = d.repositories;
    value(await provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    value(await provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    value(await provenance.addVerification(E1, makeVerification('1', { id: V1 })));
    value(await provenance.updateTransactionReceipt(T1, { receipt: 'success', blockNumber: '12' }));
    const ops = await queue(d);
    expect(ops.map((o) => [o.kind, o.worldId])).toEqual([
      ['event.insert', W1],
      ['tx.insert', null],
      ['verification.insert', null],
      ['tx.update_receipt', null],
    ]);
    expect(await replayTwice(d, backend)).toEqual([
      'event.insert',
      'tx.insert',
      'verification.insert',
      'tx.update_receipt',
    ]);
    const stored = value(await d.cloud.repositories.provenance.getEvent(E1));
    expect(stored.transactions[0]).toMatchObject({ id: T1, receipt: 'success' });
    expect(stored.verifications).toHaveLength(1);
  });

  it('delete an event that reached the cloud with its records, replay safely', async () => {
    const { backend, d } = await deviceWithWorld();
    const { provenance } = d.repositories;
    value(await provenance.appendEvent(makeEvent('2', { id: E2, worldId: W1 })));
    await d.runner.run();
    value(await provenance.deleteEvent(E2));
    expect(await replayTwice(d, backend)).toEqual(['event.delete']);
    expect(backend.rows('provenance_events')).toHaveLength(0);
  });

  it('deleting a report the cloud holds queues report.delete and replays safely', async () => {
    const { backend, d } = await deviceWithWorld();
    value(await d.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(
      await d.repositories.results.saveResult(
        makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 }),
      ),
    );
    value(
      await d.repositories.reports.saveReport(
        makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 }),
      ),
    );
    await d.runner.run();
    expect(backend.rows('impact_reports')).toHaveLength(1);
    value(await d.repositories.reports.deleteReport(P1));
    expect((await queue(d)).map((o) => [o.kind, o.worldId])).toEqual([['report.delete', W1]]);
    expect(await replayTwice(d, backend)).toEqual(['report.delete']);
    expect(backend.rows('impact_reports')).toHaveLength(0);
  });

  it('an event of a world deleted before it was sent is sent without the world', async () => {
    const { backend, d } = await deviceWithWorld();
    value(await d.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    value(await d.repositories.worlds.deleteWorld(W1));
    const ops = await queue(d);
    expect(ops.map((o) => [o.kind, o.worldId])).toEqual([
      ['event.insert', null],
      ['world.delete', W1],
    ]);
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(backend.rows('provenance_events')).toHaveLength(1);
    expect(backend.rows('provenance_events')[0]?.world_id).toBeNull();
  });

  it('an event that never left the device and is deleted sends nothing', async () => {
    const { backend, d } = await deviceWithWorld();
    const before = backend.calls.length;
    value(await d.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    value(await d.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    value(await d.repositories.provenance.deleteEvent(E1));
    expect(await queue(d)).toHaveLength(0);
    await d.runner.run();
    expect(backend.calls.length).toBe(before);
  });
});

describe('stored files and backups', () => {
  const sha = 'ab'.repeat(32);

  const rawOp = (kind: OutboxOperation['kind'], worldId: string | null, payload: unknown) => ({
    id: `${kind}-${String(worldId)}`,
    userId: TEST_USER,
    worldId,
    kind,
    payload,
    state: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    createdAt: 0,
  });
  const reservePayload = {
    id: B1,
    worldId: W1,
    name: 'World',
    sizeBytes: 40,
    sha256: sha,
    gzip: false,
  };

  it('a backup reserved for a world that is deleted before the push keeps its row without the world', async () => {
    const { backend, d } = await deviceWithWorld();
    await d.db.add('outbox', rawOp('backup.reserve', W1, reservePayload));
    value(await d.repositories.worlds.deleteWorld(W1));
    const ops = await queue(d);
    expect(ops.map((o) => [o.kind, o.worldId])).toEqual([
      ['backup.reserve', null],
      ['world.delete', W1],
    ]);
    expect(ops[0]?.payload).toMatchObject({ id: B1, worldId: null });
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(backend.rows('world_backups')).toHaveLength(1);
    expect(backend.rows('world_backups')[0]?.world_id).toBeNull();
  });

  it('the runner lets queued backup steps outlive a world deletion that was queued after them', async () => {
    const { backend, d } = await deviceWithWorld();
    await d.db.add('outbox', rawOp('backup.reserve', W1, reservePayload));
    await d.db.add('outbox', rawOp('backup.mark_uploaded', W1, { id: B1 }));
    await d.db.add('outbox', rawOp('world.delete', W1, { worldId: W1 }));
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(backend.rows('world_backups')[0]).toMatchObject({ id: B1, world_id: null });
    // The mark step ran and found no object: it is held as failed, not removed.
    const left = await queue(d);
    expect(left.map((o) => [o.kind, o.worldId, o.state])).toEqual([
      ['backup.mark_uploaded', null, 'failed'],
    ]);
  });

  it('reserve, mark uploaded and delete replay safely for source files', async () => {
    const { backend, d } = await deviceWithWorld();
    const base = { userId: d.userId, worldId: W1, state: 'queued' as const, attempts: 0 };
    const make = (
      kind: OutboxOperation['kind'],
      payload: unknown,
      seq: number,
    ): OutboxOperation => ({
      ...base,
      id: `f${String(seq)}`,
      seq,
      kind,
      payload,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: 0,
    });
    const reserve = make(
      'file.reserve',
      { id: F1, worldId: W1, role: 'entities', name: 'e.csv', sizeBytes: 12, sha256: sha },
      1,
    );
    const ctx = (op: OutboxOperation) => ({ op, local: d.local, cloud: d.cloud });
    expect(await pushOperation(ctx(reserve), reserve)).toEqual({ status: 'done' });
    const once = snapshot(backend);
    expect(await pushOperation(ctx(reserve), reserve)).toEqual({ status: 'done' });
    expect(snapshot(backend)).toBe(once);
    expect(backend.rows('source_files')[0]).toMatchObject({ id: F1, upload_state: 'reserved' });

    // The object is not in Storage yet: the row stays reserved and the operation fails visibly.
    const mark = make('file.mark_uploaded', { id: F1 }, 2);
    expect(await pushOperation(ctx(mark), mark)).toEqual({
      status: 'failed',
      reason: 'object_missing',
    });
    const path = String(backend.rows('source_files')[0]?.storage_path);
    await uploadObject(d, 'source-csv', path);
    expect(await pushOperation(ctx(mark), mark)).toEqual({ status: 'done' });
    const marked = snapshot(backend);
    expect(await pushOperation(ctx(mark), mark)).toEqual({ status: 'done' });
    expect(snapshot(backend)).toBe(marked);
    expect(backend.rows('source_files')[0]).toMatchObject({ upload_state: 'uploaded' });

    const del = make('file.delete', { id: F1 }, 3);
    expect(await pushOperation(ctx(del), del)).toEqual({ status: 'done' });
    expect(await pushOperation(ctx(del), del)).toEqual({ status: 'done' });
    expect(backend.rows('source_files')).toHaveLength(0);
  });

  it('reserve, mark uploaded and delete replay safely for backups', async () => {
    const { backend, d } = await deviceWithWorld();
    const make = (
      kind: OutboxOperation['kind'],
      payload: unknown,
      seq: number,
    ): OutboxOperation => ({
      id: `b${String(seq)}`,
      seq,
      userId: d.userId,
      worldId: null,
      kind,
      payload,
      state: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: 0,
    });
    const ctx = (op: OutboxOperation) => ({ op, local: d.local, cloud: d.cloud });
    const reserve = make(
      'backup.reserve',
      { id: B1, worldId: W1, name: 'World', sizeBytes: 40, sha256: sha, gzip: false },
      1,
    );
    expect(await pushOperation(ctx(reserve), reserve)).toEqual({ status: 'done' });
    const once = snapshot(backend);
    expect(await pushOperation(ctx(reserve), reserve)).toEqual({ status: 'done' });
    expect(snapshot(backend)).toBe(once);
    const path = String(backend.rows('world_backups')[0]?.storage_path);
    await uploadObject(d, 'backups', path);
    const mark = make('backup.mark_uploaded', { id: B1 }, 2);
    expect(await pushOperation(ctx(mark), mark)).toEqual({ status: 'done' });
    expect(await pushOperation(ctx(mark), mark)).toEqual({ status: 'done' });
    expect(backend.rows('world_backups')[0]).toMatchObject({ upload_state: 'uploaded' });
    const del = make('backup.delete', { id: B1 }, 3);
    expect(await pushOperation(ctx(del), del)).toEqual({ status: 'done' });
    expect(await pushOperation(ctx(del), del)).toEqual({ status: 'done' });
    expect(backend.rows('world_backups')).toHaveLength(0);
  });

  it('refuses a reserved row that belongs to different content', async () => {
    const { d } = await deviceWithWorld();
    const op: OutboxOperation = {
      id: 'x',
      seq: 1,
      userId: d.userId,
      worldId: W1,
      kind: 'file.reserve',
      payload: { id: F1, worldId: W1, role: 'entities', name: 'e.csv', sizeBytes: 12, sha256: sha },
      state: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: 0,
    };
    const ctx = { op, local: d.local, cloud: d.cloud };
    await pushOperation(ctx, op);
    const other = { ...op, payload: { ...(op.payload as object), sha256: 'cd'.repeat(32) } };
    expect(await pushOperation({ ...ctx, op: other }, other)).toEqual({
      status: 'failed',
      reason: 'already_exists',
    });
  });
});

async function uploadObject(d: SyncDevice, bucket: 'source-csv' | 'backups', path: string) {
  const type = bucket === 'backups' ? 'application/json' : 'text/csv';
  const o = await d.storage
    .storage(d.userId)
    .from(bucket)
    .upload(path, new Blob(['x'], { type }), { contentType: type, upsert: false });
  if (o.error !== null) throw new Error(`upload failed: ${JSON.stringify(o.error)}`);
}
