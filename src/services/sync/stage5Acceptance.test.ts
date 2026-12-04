/**
 * Stage 5 acceptance (design 5.12, R-17.4 AC7 and AC8): every conflict class, each with two
 * simulated devices of one account on one fake project. The classes are those of design 5.4:
 * immutable rows, append-only facts, mutable rows with revisions (world metadata, scenarios,
 * layouts), derived provenance status, and a record deleted in the cloud while changes for it are
 * queued. Layout and metadata cases have their own files (`layoutConflicts.test.ts`,
 * `conflicts.test.ts`); here each class is shown to end in a defined, non-lossy state.
 */
import { describe, expect, it } from 'vitest';
import { deriveStatus } from '../../core/events';
import { W1, bigWorld, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import {
  eventHashOf,
  makeEvent,
  makeScenario,
  makeStoredReport,
  makeStoredResult,
  makeTransaction,
  makeVerification,
  makeWorld,
} from '../../testing/repository-contract';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import { listRevisionConflicts, resolveRevisionConflict } from './conflicts';
import { discardDeletedWorld, worldsDeletedInCloud } from './deletedInCloud';
import { pullOnce } from './pull';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const R1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const E1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const E2 = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
const T1 = '99999999-9999-4999-8999-999999999999';
const T2 = '98989898-9898-4898-8898-989898989898';
const V1 = '88888888-8888-4888-8888-888888888888';
const V2 = '87878787-8787-4787-8787-878787878787';

async function twoDevices(world = makeWorld({ id: W1 })) {
  const backend = createFakeSupabase();
  const a = await createSyncDevice({ backend });
  value(await a.repositories.worlds.createWorld(world));
  await a.runner.run();
  const b = await createSyncDevice({ backend });
  await b.pull();
  return { backend, a, b };
}
const snap = (b: ReturnType<typeof createFakeSupabase>, table: string): string =>
  JSON.stringify(b.rows(table), (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
const queued = async (d: SyncDevice) => (await d.local.outbox.list()).map((o) => [o.kind, o.state]);

describe('immutable rows', () => {
  it('a duplicate with equal content is ignored, from either device', async () => {
    const { backend, a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await a.runner.run();
    await b.pull();
    // Both devices saved the same result record (same id, same content).
    const result = makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 });
    value(await a.repositories.results.saveResult(result));
    value(await b.repositories.results.saveResult(result));
    await a.runner.run();
    await b.runner.run();
    expect(backend.rows('scenario_results')).toHaveLength(1);
    expect(await queued(b)).toEqual([]);
  });

  it('a result with other content under the same id is refused and the stored one is never overwritten', async () => {
    const { backend, a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await a.runner.run();
    await b.pull();
    value(
      await a.repositories.results.saveResult(
        makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 }),
      ),
    );
    await a.runner.run();
    const stored = snap(backend, 'scenario_results');
    value(
      await b.repositories.results.saveResult(
        makeStoredResult({
          id: R1,
          worldId: W1,
          scenarioId: S1,
          datasetHash: `0x${'ab'.repeat(32)}`,
        }),
      ),
    );
    await b.runner.run();
    expect(snap(backend, 'scenario_results')).toBe(stored);
    expect((await b.local.outbox.list())[0]).toMatchObject({
      kind: 'result.insert',
      state: 'failed',
      lastError: 'data_integrity',
    });
    // The device's own copy is kept until the user decides.
    expect(value(await b.repositories.results.getResult(R1)).datasetHash).toBe(
      `0x${'ab'.repeat(32)}`,
    );
  });

  it('a report with other content under the same id is refused the same way', async () => {
    const { backend, a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(
      await a.repositories.results.saveResult(
        makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 }),
      ),
    );
    value(
      await a.repositories.reports.saveReport(
        makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 }),
      ),
    );
    await a.runner.run();
    await b.pull();
    // The result and the report are fetched when the scenario is opened.
    value(await b.cached.results.listResults(S1));
    value(await b.cached.reports.listReports(W1));
    const other = makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 });
    // The device already holds the account's report, so it refuses a different one under that id
    // at once, as a data error, and queues nothing.
    const refused = await b.repositories.reports.saveReport({
      ...other,
      createdAt: other.createdAt + 1,
    });
    expect(refused).toMatchObject({ ok: false, error: { kind: 'integrity' } });
    expect(await b.local.outbox.list()).toHaveLength(0);
    expect(backend.rows('impact_reports')).toHaveLength(1);
  });

  it('entity rows that differ from the stored ones are refused and the stored rows stay', async () => {
    const { backend, a } = await twoDevices(bigWorld(5, 0));
    const before = snap(backend, 'entities');
    const other = await createSyncDevice({ backend });
    const changed = bigWorld(5, 0);
    value(
      await other.repositories.worlds.createWorld({
        ...changed,
        entities: changed.entities.map((e, i) => (i === 2 ? { ...e, name: 'Changed' } : e)),
      }),
    );
    await other.runner.run();
    expect(snap(backend, 'entities')).toBe(before);
    expect((await other.local.outbox.list()).find((o) => o.state === 'failed')).toMatchObject({
      kind: 'world.upload_entities',
    });
    expect(a.userId).toBe(other.userId);
  });

  describe('found by a pull', () => {
    it('a world whose hash changed in the account is reported and not overwritten', async () => {
      const { backend, b } = await twoDevices();
      backend.tamper(
        'worlds',
        (r) => r.id === W1,
        () => ({ dataset_hash: `0x${'cd'.repeat(32)}` }),
      );
      const before: unknown = await b.db.get('worlds', W1);
      const syncedAt = await b.local.cache.lastSynced();
      const summary = await b.pull();
      expect(summary.status).toBe('incomplete');
      expect(summary.problems).toEqual([{ worldId: W1, reason: 'integrity' }]);
      expect(await b.db.get('worlds', W1)).toEqual(before);
      expect(await b.local.cache.lastSynced()).toBe(syncedAt);
    });

    it('a stored row whose content differs from the downloaded one is reported and kept', async () => {
      const { backend, b } = await twoDevices(bigWorld(5, 0));
      // The device lost part of the world and holds a doctored copy of one row.
      await b.db.delete('entities', [W1, 'e000004']);
      const row = (await b.db.get('entities', [W1, 'e000001'])) as Record<string, unknown>;
      await b.db.put('entities', { ...row, name: 'Doctored' });
      const summary = await b.pull();
      expect(summary.problems).toContainEqual({ worldId: W1, reason: 'integrity' });
      expect(await b.db.get('entities', [W1, 'e000001'])).toMatchObject({ name: 'Doctored' });
      expect(backend.rows('entities').find((r) => r.key === 'e000001')?.name).not.toBe('Doctored');
    });

    it('an event that the account holds with other content is reported and not overwritten', async () => {
      const { backend, a, b } = await twoDevices();
      value(await a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
      value(await a.repositories.provenance.appendEvent(makeEvent('2', { id: E2, worldId: W1 })));
      await a.runner.run();
      await b.pull();
      // The account's row E1 now carries the content of E2 (and a matching hash).
      const second = backend.rows('provenance_events').find((r) => r.id === E2);
      backend.tamper(
        'provenance_events',
        (r) => r.id === E1,
        () => ({ canonical_json: second?.canonical_json, event_hash: eventHashOf('{"n":"2"}') }),
      );
      backend.remove('provenance_events', (r) => r.id === E2);
      const summary = await b.pull();
      expect(summary.status).toBe('incomplete');
      expect(summary.problems).toEqual([{ worldId: '', reason: 'integrity', ids: [E1] }]);
      const local = value(await b.cached.provenance.getEvent(E1));
      expect(local.canonicalJson).toBe('{"n":"1"}');
    });

    it('a transaction whose hash changed in the account is reported', async () => {
      const { backend, a, b } = await twoDevices();
      value(await a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
      value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
      await a.runner.run();
      await b.pull();
      backend.tamper(
        'anchor_transactions',
        (r) => r.id === T1,
        () => ({ tx_hash: `0x${'77'.repeat(32)}` }),
      );
      const summary = await b.pull();
      expect(summary.problems).toEqual([{ worldId: '', reason: 'integrity', ids: [E1] }]);
      expect(value(await b.cached.provenance.getEvent(E1)).transactions[0]?.txHash).toBe(
        makeTransaction('1').txHash,
      );
    });

    it("a result or report stored here with other content is named and kept when the cloud's copy arrives", async () => {
      const { b } = await twoDevices();
      value(await b.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
      const mine = makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 });
      value(await b.repositories.results.saveResult(mine));
      const theirs = { ...mine, datasetHash: `0x${'ab'.repeat(32)}` as const };
      expect(await b.local.cache.putResults([theirs])).toEqual([R1]);
      expect(await b.local.cache.putResults([mine])).toEqual([]);
      expect(value(await b.repositories.results.getResult(R1)).datasetHash).toBe(mine.datasetHash);
    });

    it('reports nothing when the same content comes back', async () => {
      const { a, b } = await twoDevices();
      value(await a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
      value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
      value(await a.repositories.provenance.addVerification(E1, makeVerification('1', { id: V1 })));
      await a.runner.run();
      await b.pull();
      expect((await b.pull()).problems).toEqual([]);
      expect((await a.pull()).problems).toEqual([]);
    });
  });
});

describe('append-only facts', () => {
  async function withEvent() {
    const t = await twoDevices();
    value(await t.a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    await t.a.runner.run();
    await t.b.pull();
    return t;
  }

  it('transactions and checks from two devices are merged by union', async () => {
    const { a, b } = await withEvent();
    value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    value(await a.repositories.provenance.addVerification(E1, makeVerification('1', { id: V1 })));
    value(await b.repositories.provenance.addTransaction(E1, makeTransaction('2', { id: T2 })));
    value(await b.repositories.provenance.addVerification(E1, makeVerification('2', { id: V2 })));
    await a.runner.run();
    await b.runner.run();
    await a.pull();
    await b.pull();
    for (const d of [a, b]) {
      const event = value(await d.cached.provenance.getEvent(E1));
      expect(event.transactions.map((t) => t.id).sort()).toEqual([T1, T2].sort());
      expect(event.verifications.map((v) => v.id).sort()).toEqual([V1, V2].sort());
    }
  });

  it('a receipt moves from pending to terminal on the other device and never back', async () => {
    const { backend, a, b } = await withEvent();
    value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    await a.runner.run();
    await b.pull();
    value(
      await a.repositories.provenance.updateTransactionReceipt(T1, {
        receipt: 'success',
        blockNumber: '12',
      }),
    );
    await a.runner.run();
    // The other device has not synced since: it still shows the receipt as pending, and reports a
    // different terminal state. The account refuses it and keeps `success`.
    value(await b.repositories.provenance.updateTransactionReceipt(T1, { receipt: 'reverted' }));
    await b.runner.run();
    expect(backend.rows('anchor_transactions')[0]).toMatchObject({ receipt: 'success' });
    expect((await b.local.outbox.list())[0]).toMatchObject({
      kind: 'tx.update_receipt',
      state: 'failed',
    });
  });

  it('the same receipt reported twice is accepted', async () => {
    const { backend, a, b } = await withEvent();
    value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    await a.runner.run();
    await b.pull();
    for (const d of [a, b]) {
      value(
        await d.repositories.provenance.updateTransactionReceipt(T1, {
          receipt: 'success',
          blockNumber: '12',
        }),
      );
      await d.runner.run();
    }
    expect(backend.rows('anchor_transactions')[0]).toMatchObject({ receipt: 'success' });
    expect(await queued(b)).toEqual([]);
  });
});

describe('provenance status is derived, never merged', () => {
  it("follows the union of both devices' facts after a sync", async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    await a.runner.run();
    await b.pull();
    value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    await a.runner.run();
    await b.pull();
    const status = async (d: SyncDevice) => {
      const e = value(await d.cached.provenance.getEvent(E1));
      return deriveStatus({ transactions: e.transactions, verifications: e.verifications }).status;
    };
    expect(await status(b)).toBe('submitted');
    value(
      await b.repositories.provenance.updateTransactionReceipt(T1, {
        receipt: 'success',
        blockNumber: '12',
      }),
    );
    await b.runner.run();
    await a.pull();
    expect(await status(a)).toBe('confirmed');
    value(await a.repositories.provenance.addVerification(E1, makeVerification('1', { id: V1 })));
    await a.runner.run();
    await b.pull();
    expect(await status(b)).toBe('verified');
    // Nothing named a status in the stored rows.
    const stored = JSON.stringify(await b.db.getAll('events'));
    expect(stored).not.toMatch(/"status"/);
  });
});

describe('mutable rows with revisions', () => {
  it('a world renamed on both devices is held, and each choice ends with one version', async () => {
    for (const choice of ['mine', 'cloud'] as const) {
      const { backend, a, b } = await twoDevices();
      value(await a.repositories.worlds.updateWorldMetadata(W1, { name: 'From A' }, 1));
      await a.runner.run();
      value(await b.repositories.worlds.updateWorldMetadata(W1, { name: 'From B' }, 1));
      await b.runner.run();
      expect(backend.rows('worlds')[0]).toMatchObject({ name: 'From A' });
      const [conflict] = await listRevisionConflicts(b.local);
      if (!conflict) throw new Error('no conflict');
      await resolveRevisionConflict(
        { local: b.local, device: b.repositories, cloud: b.cloud.repositories },
        conflict.seq,
        choice,
        2,
      );
      await b.runner.run();
      await b.pull();
      await a.pull();
      const expected = choice === 'mine' ? 'From B' : 'From A';
      expect(backend.rows('worlds')[0]).toMatchObject({ name: expected });
      for (const d of [a, b]) {
        expect(value(await d.cached.worlds.listWorlds())[0]?.name).toBe(expected);
      }
    }
  });

  it('a scenario edited on both devices can be kept as both versions', async () => {
    const { backend, a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await a.runner.run();
    await b.pull();
    value(await a.repositories.scenarios.updateScenario(S1, { name: 'From A' }, 1));
    await a.runner.run();
    value(await b.repositories.scenarios.updateScenario(S1, { name: 'From B' }, 1));
    await b.runner.run();
    const [conflict] = await listRevisionConflicts(b.local);
    if (!conflict) throw new Error('no conflict');
    await resolveRevisionConflict(
      { local: b.local, device: b.repositories, cloud: b.cloud.repositories },
      conflict.seq,
      'both',
      2,
    );
    await b.runner.run();
    await a.pull();
    expect(
      backend
        .rows('scenarios')
        .map((r) => r.name)
        .sort(),
    ).toEqual(['From A', 'From B (my copy)']);
    expect(
      value(await a.cached.scenarios.listScenarios(W1))
        .map((s) => s.name)
        .sort(),
    ).toEqual(['From A', 'From B (my copy)']);
  });

  it('layout moves on different nodes are both kept, on the same node the later accepted one wins', async () => {
    const { backend, a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1], b: [1, 1] }, 0));
    value(await b.repositories.layouts.applyLayout(W1, { b: [2, 2], c: [2, 2] }, 0));
    await a.runner.run();
    await b.runner.run();
    expect(backend.rows('world_layouts')[0]).toMatchObject({
      positions: { a: [1, 1], b: [2, 2], c: [2, 2] },
      previous_positions: { a: [1, 1], b: [1, 1] },
    });
  });
});

describe('a record deleted in the cloud', () => {
  it("holds this device's changes, keeps the data for export, and discards on request", async () => {
    const { a, b } = await twoDevices();
    value(await b.repositories.worlds.updateWorldMetadata(W1, { name: 'Edited offline' }, 1));
    value(await a.repositories.worlds.deleteWorld(W1));
    await a.runner.run();
    // The rename is sent first, finds the world gone and is held with the rest of the world.
    await b.runner.run();
    await b.pull();
    expect(await worldsDeletedInCloud(b.local)).toEqual([W1]);
    expect(value(await b.cached.worlds.getWorld(W1)).name).toBe('Edited offline');
    await discardDeletedWorld(b.local, W1);
    expect(await b.local.outbox.list()).toHaveLength(0);
  });

  it('removes a scenario deleted elsewhere unless results saved here are still queued', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await a.runner.run();
    await b.pull();
    value(
      await b.repositories.results.saveResult(
        makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 }),
      ),
    );
    value(await a.repositories.scenarios.deleteScenario(S1));
    await a.runner.run();
    await b.pull();
    expect(value(await b.cached.scenarios.listScenarios(W1))).toHaveLength(1);
    // Once the queued result is given up, the scenario goes with the next pull.
    const [op] = await b.local.outbox.list();
    await b.local.outbox.remove(op?.seq ?? -1);
    await b.db.delete('scenarioResults', R1);
    await b.pull();
    expect(value(await b.cached.scenarios.listScenarios(W1))).toHaveLength(0);
  });
});

describe('an edit made while a pull is running', () => {
  /** A device whose cloud pauses the pull in the middle of reading a world's scenarios and layout. */
  function pausing(d: SyncDevice, during: () => Promise<void>) {
    const real = d.cloud;
    let once = true;
    const hook = async (): Promise<void> => {
      if (!once) return;
      once = false;
      await during();
    };
    return {
      ...real,
      repositories: {
        ...real.repositories,
        scenarios: {
          ...real.repositories.scenarios,
          listScenarios: async (worldId: string) => {
            await hook();
            return real.repositories.scenarios.listScenarios(worldId);
          },
        },
        layouts: {
          ...real.repositories.layouts,
          getLayout: async (worldId: string) => {
            await hook();
            return real.repositories.layouts.getLayout(worldId);
          },
        },
      },
    };
  }

  it('is not overwritten on screen: the scenario keeps the edit', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await a.runner.run();
    await b.pull();
    value(await a.repositories.scenarios.updateScenario(S1, { name: 'From A' }, 1));
    await a.runner.run();
    const summary = await pullOnce({
      local: b.local,
      cloud: pausing(b, async () => {
        value(
          await b.repositories.scenarios.updateScenario(S1, { name: 'Typed during the pull' }, 1),
        );
      }),
    });
    expect(summary.status).toBe('complete');
    expect(value(await b.cached.scenarios.getScenario(S1)).name).toBe('Typed during the pull');
    // The edit then goes out, meets the other device's change and is held for the user's choice.
    await b.runner.run();
    expect(await listRevisionConflicts(b.local)).toHaveLength(1);
    expect(value(await b.cached.scenarios.getScenario(S1)).name).toBe('Typed during the pull');
  });

  it('is not overwritten on screen: the layout keeps the move', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    await a.runner.run();
    await pullOnce({
      local: b.local,
      cloud: pausing(b, async () => {
        value(await b.repositories.layouts.applyLayout(W1, { b: [2, 2] }, 0));
      }),
    });
    expect(value(await b.cached.layouts.getLayout(W1)).positions).toEqual({ b: [2, 2] });
    await b.runner.run();
    expect(value(await b.cached.layouts.getLayout(W1)).positions).toEqual({ a: [1, 1], b: [2, 2] });
  });
});

describe('every operation of both devices ends in a defined state', () => {
  it('no operation is left in_progress or silently dropped after a mixed session', async () => {
    const { backend, a, b } = await twoDevices();
    value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(await b.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    await a.runner.run();
    await b.runner.run();
    for (const d of [a, b]) {
      const left = await d.local.outbox.list();
      expect(left.filter((o) => o.state === 'in_progress')).toEqual([]);
    }
    expect(backend.rows('scenarios')).toHaveLength(1);
    expect(backend.rows('world_layouts')).toHaveLength(1);
  });
});
