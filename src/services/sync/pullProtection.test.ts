import { describe, expect, it } from 'vitest';
import { W1, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import {
  makeEvent,
  makeScenario,
  makeStoredReport,
  makeStoredResult,
  makeTransaction,
  makeVerification,
  makeWorld,
} from '../../testing/repository-contract';
import { createSyncDevice } from '../../testing/syncHarness';
import { discardDeletedWorld } from './deletedInCloud';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const R1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const E1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const T1 = '99999999-9999-4999-8999-999999999999';
const V1 = '88888888-8888-4888-8888-888888888888';

async function twoDevices() {
  const backend = createFakeSupabase();
  const a = await createSyncDevice({ backend });
  value(await a.repositories.worlds.createWorld(makeWorld({ id: W1 })));
  value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
  value(await a.repositories.layouts.applyLayout(W1, { a: [1, 2] }, 0));
  await a.runner.run();
  const b = await createSyncDevice({ backend });
  await b.pull();
  return { backend, a, b };
}

describe('a pull never replaces a record with local changes', () => {
  it('keeps a scenario edited after the pull listed the queued operations', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.scenarios.updateScenario(S1, { name: 'From A' }, 1));
    await a.runner.run();
    const cloudScenario = value(await a.cloud.repositories.scenarios.getScenario(S1));
    // The edit happens after the pull took its snapshot of pending subjects (an empty set).
    value(await b.repositories.scenarios.updateScenario(S1, { name: 'Mine' }, 1));
    const counts = await b.local.cache.applyScenarios(W1, [cloudScenario], new Set());
    expect(counts).toEqual({ written: 0, removed: 0 });
    expect(value(await b.cached.scenarios.getScenario(S1)).name).toBe('Mine');
  });

  it('keeps a layout moved after the pull listed the queued operations', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { b: [9, 9] }, 1));
    await a.runner.run();
    const cloudLayout = value(await a.cloud.repositories.layouts.getLayout(W1));
    value(await b.repositories.layouts.applyLayout(W1, { a: [5, 5] }, 1));
    expect(await b.local.cache.applyLayout(cloudLayout, new Set())).toBe(false);
    expect(value(await b.cached.layouts.getLayout(W1)).positions).toEqual({ a: [5, 5] });
  });

  it('keeps a scenario removed in the cloud while its saved result and report are still queued', async () => {
    const { a, b } = await twoDevices();
    b.online.value = false;
    value(
      await b.repositories.results.saveResult(
        makeStoredResult({ id: R1, worldId: W1, scenarioId: S1 }),
      ),
    );
    value(
      await b.repositories.reports.saveReport(
        makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 }),
      ),
    );
    b.online.value = true;
    value(await a.repositories.scenarios.deleteScenario(S1));
    await a.runner.run();

    await b.pull();
    expect(value(await b.cached.scenarios.listScenarios(W1)).map((s) => s.id)).toEqual([S1]);
    expect(value(await b.repositories.results.listResults(S1)).results).toHaveLength(1);
    expect((await b.local.outbox.list()).map((o) => o.kind)).toEqual([
      'result.insert',
      'report.insert',
    ]);
  });

  it('removes the scenario once nothing of it is waiting any more', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.scenarios.deleteScenario(S1));
    await a.runner.run();
    await b.pull();
    expect(value(await b.cached.scenarios.listScenarios(W1))).toHaveLength(0);
  });
});

describe('discarding a world deleted in the cloud', () => {
  it('also removes the transaction and check operations of its unsent events', async () => {
    const backend = createFakeSupabase();
    const a = await createSyncDevice({ backend });
    value(await a.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await a.runner.run();
    const b = await createSyncDevice({ backend });
    await b.pull();
    // On device B: an event with a transaction and a check that were never sent.
    b.online.value = false;
    value(await b.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    value(await b.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
    value(await b.repositories.provenance.addVerification(E1, makeVerification('1', { id: V1 })));
    b.online.value = true;
    value(await a.repositories.worlds.deleteWorld(W1));
    await a.runner.run();
    await b.pull();
    expect((await b.local.outbox.list()).map((o) => o.kind).sort()).toEqual([
      'event.insert',
      'tx.insert',
      'verification.insert',
    ]);

    await discardDeletedWorld(b.local, W1);
    expect(await b.local.outbox.list()).toHaveLength(0);
    expect(value(await b.cached.provenance.listEvents()).events).toHaveLength(0);
    expect(await b.db.count('transactions')).toBe(0);
    expect(await b.db.count('verifications')).toBe(0);
  });
});
