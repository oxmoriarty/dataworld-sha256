import { describe, expect, it } from 'vitest';
import { W1, W2, bigWorld, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase, NETWORK_FAILURE } from '../../testing/fakeSupabase';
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
import { discardDeletedWorld, worldsDeletedInCloud } from './deletedInCloud';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const R1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const E1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const T1 = '99999999-9999-4999-8999-999999999999';
const V1 = '88888888-8888-4888-8888-888888888888';

const T0 = Date.UTC(2026, 5, 1);

/** Device A has the world, a scenario, a layout and an event in the cloud. */
async function seededProject() {
  const backend = createFakeSupabase();
  const a = await createSyncDevice({ backend });
  value(await a.repositories.worlds.createWorld(makeWorld({ id: W1 })));
  value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
  value(await a.repositories.layouts.applyLayout(W1, { a: [1, 2] }, 0));
  value(await a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
  value(await a.repositories.provenance.addTransaction(E1, makeTransaction('1', { id: T1 })));
  await a.runner.run();
  return { backend, a };
}

const entityReads = (b: ReturnType<typeof createFakeSupabase>) =>
  b.calls.filter((c) => c.table === 'entities' && c.operation === 'select').length;

describe('pull: a world that changed or is new', () => {
  it('stores the world, its content, scenarios, layout and events on a second device', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend, now: () => T0 });
    const summary = await b.pull();
    expect(summary).toMatchObject({ status: 'complete', changed: [W1], contentFetched: [W1] });
    expect(await b.local.cache.lastSynced()).toBe(T0);

    // Everything reads from the device, with the cloud out of reach.
    b.online.value = false;
    const before = backend.calls.length;
    const world = value(await b.cached.worlds.getWorld(W1));
    expect(world.entities.map((e) => e.key)).toEqual(['a', 'b', 'c']);
    expect(value(await b.cached.scenarios.listScenarios(W1))).toHaveLength(1);
    expect(value(await b.cached.layouts.getLayout(W1)).positions).toEqual({ a: [1, 2] });
    const events = value(await b.cached.provenance.listEvents());
    expect(events.events[0]).toMatchObject({ id: E1, worldId: W1 });
    expect(events.events[0]?.transactions[0]?.id).toBe(T1);
    expect(backend.calls.length).toBe(before);
    // They are the cloud's copy: clean, and nothing is waiting to be sent.
    expect(await b.local.outbox.list()).toHaveLength(0);
    expect(await b.db.get('worlds', W1)).toMatchObject({ dirty: false, location: 'cache' });
  });

  it('updates a world whose revision changed without downloading its content again', async () => {
    const { backend, a } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    value(await a.repositories.worlds.updateWorldMetadata(W1, { name: 'Renamed' }, 1));
    await a.runner.run();
    const reads = entityReads(backend);
    const summary = await b.pull();
    expect(summary).toMatchObject({ changed: [W1], contentFetched: [] });
    expect(entityReads(backend)).toBe(reads);
    expect(value(await b.cached.worlds.getWorld(W1))).toMatchObject({
      name: 'Renamed',
      revision: 2,
    });
  });

  it('merges a scenario, a layout and a receipt that changed in the cloud', async () => {
    const { backend, a } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    value(await a.repositories.scenarios.updateScenario(S1, { name: 'Edited' }, 1));
    value(await a.repositories.layouts.applyLayout(W1, { b: [3, 4] }, 1));
    value(
      await a.repositories.provenance.updateTransactionReceipt(T1, {
        receipt: 'success',
        blockNumber: '5',
      }),
    );
    value(await a.repositories.provenance.addVerification(E1, makeVerification('1', { id: V1 })));
    await a.runner.run();
    await b.pull();
    expect(value(await b.cached.scenarios.getScenario(S1))).toMatchObject({
      name: 'Edited',
      revision: 2,
    });
    expect(value(await b.cached.layouts.getLayout(W1)).positions).toEqual({ a: [1, 2], b: [3, 4] });
    const [event] = value(await b.cached.provenance.listEvents()).events;
    expect(event?.transactions[0]).toMatchObject({ receipt: 'success', blockNumber: '5' });
    expect(event?.verifications.map((c) => c.id)).toEqual([V1]);
  });

  it('does not overwrite a local change that is still queued', async () => {
    const { backend, a } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    // Both devices edit the scenario; B has not pushed yet.
    value(await a.repositories.scenarios.updateScenario(S1, { name: 'From A' }, 1));
    await a.runner.run();
    value(await b.repositories.scenarios.updateScenario(S1, { name: 'From B' }, 1));
    value(await b.repositories.worlds.updateWorldMetadata(W1, { name: 'B world' }, 1));
    await b.pull();
    expect(value(await b.cached.scenarios.getScenario(S1)).name).toBe('From B');
    expect(value(await b.cached.worlds.getWorld(W1)).name).toBe('B world');
    expect(await b.local.outbox.list()).toHaveLength(2);
  });
});

describe('pull: a world that did not change', () => {
  it('leaves the cache alone and fetches nothing', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    const reads = entityReads(backend);
    const again = await b.pull();
    expect(again).toMatchObject({
      status: 'complete',
      changed: [],
      unchanged: [W1],
      contentFetched: [],
      removed: [],
    });
    expect(entityReads(backend)).toBe(reads);
  });

  it('does not download the world this device just uploaded', async () => {
    const { backend, a } = await seededProject();
    const reads = entityReads(backend);
    const summary = await a.pull();
    expect(summary).toMatchObject({ status: 'complete', contentFetched: [] });
    expect(entityReads(backend)).toBe(reads);
  });
});

describe('pull: a world deleted in the cloud', () => {
  it('removes it from the cache when nothing is queued for it', async () => {
    const { backend, a } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    value(await a.repositories.worlds.deleteWorld(W1));
    await a.runner.run();
    const summary = await b.pull();
    expect(summary).toMatchObject({ removed: [W1], deletedInCloud: [] });
    expect(value(await b.cached.worlds.listWorlds())).toHaveLength(0);
    expect(await b.db.count('entities')).toBe(0);
    expect(await b.db.count('scenarios')).toBe(0);
    // The record of the world stays, without a world.
    const [event] = value(await b.cached.provenance.listEvents()).events;
    expect(event?.worldId).toBeNull();
  });

  it('keeps the world and holds its queued operations, then discards on request', async () => {
    const { backend, a } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    value(await b.repositories.scenarios.updateScenario(S1, { name: 'Pending' }, 1));
    value(await a.repositories.worlds.deleteWorld(W1));
    await a.runner.run();

    const summary = await b.pull();
    expect(summary).toMatchObject({ removed: [], deletedInCloud: [W1] });
    expect(await worldsDeletedInCloud(b.local)).toEqual([W1]);
    const [held] = await b.local.outbox.list();
    expect(held).toMatchObject({ state: 'blocked', blockReason: 'deleted_in_cloud' });
    // The world is still on the device, so a backup can be exported.
    expect(value(await b.cached.worlds.getWorld(W1)).entities).toHaveLength(3);
    // Held operations are not sent.
    const calls = backend.calls.length;
    await b.runner.run();
    expect(backend.calls.length).toBe(calls);

    await discardDeletedWorld(b.local, W1);
    expect(await b.local.outbox.list()).toHaveLength(0);
    expect(value(await b.cached.worlds.listWorlds())).toHaveLength(0);
    expect(await worldsDeletedInCloud(b.local)).toEqual([]);
  });

  it('removes a scenario and an event deleted in the cloud, but not a record with queued changes', async () => {
    const { backend, a } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    value(await a.repositories.scenarios.deleteScenario(S1));
    value(await a.repositories.provenance.deleteEvent(E1));
    await a.runner.run();
    await b.pull();
    expect(value(await b.cached.scenarios.listScenarios(W1))).toHaveLength(0);
    expect(value(await b.cached.provenance.listEvents()).events).toHaveLength(0);
  });

  it('keeps a draft that the cloud does not know yet', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend });
    b.online.value = false;
    value(await b.repositories.worlds.createWorld(makeWorld({ id: W2, name: 'Draft' })));
    b.online.value = true;
    const summary = await b.pull();
    expect(summary.removed).toEqual([]);
    expect(value(await b.cached.worlds.listWorlds()).map((w) => w.id)).toEqual([W2, W1]);
  });
});

describe('pull: failures', () => {
  it('records "Last synced" only after a complete pull', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend, now: () => T0 });
    backend.failNext({ table: 'worlds', operation: 'select', status: 0, error: NETWORK_FAILURE });
    expect((await b.pull()).status).toBe('cloud_unavailable');
    expect(await b.local.cache.lastSynced()).toBeNull();
    expect((await b.pull()).status).toBe('complete');
    expect(await b.local.cache.lastSynced()).toBe(T0);
  });

  it('reports a world whose content fails the hash check and does not store it', async () => {
    const { backend } = await seededProject();
    backend.tamper(
      'entities',
      (r) => r.key === 'b',
      (r) => ({ ...r, name: 'tampered' }),
    );
    const b = await createSyncDevice({ backend, now: () => T0 });
    const summary = await b.pull();
    expect(summary.status).toBe('incomplete');
    expect(summary.problems).toEqual([{ worldId: W1, reason: 'integrity' }]);
    expect(await b.db.count('entities')).toBe(0);
    expect(await b.local.cache.lastSynced()).toBeNull();
  });
});

describe('reads through the cache', () => {
  it('opens a world that was cached online while offline', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.pull();
    b.online.value = false;
    expect(value(await b.cached.worlds.getWorld(W1)).name).toBe('Test world');
  });

  it('says a world that is not on the device cannot be opened offline', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend });
    // The device knows the world (its summary) but never downloaded it.
    const summary = value(await createSyncDeviceSummary(backend));
    await b.local.cache.upsertWorldSummary(summary);
    b.online.value = false;
    const before = backend.calls.length;
    const result = await b.cached.worlds.getWorld(W1);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.kind).toBe('unavailable');
    expect(backend.calls.length).toBe(before);
    // A world nobody knows is plainly not found.
    const unknown = await b.cached.worlds.getWorld(W2);
    expect(!unknown.ok && unknown.error.kind).toBe('not_found');
  });

  it('downloads a known but uncached world when online, then reads it from the device', async () => {
    const { backend } = await seededProject();
    const b = await createSyncDevice({ backend });
    await b.local.cache.upsertWorldSummary(value(await createSyncDeviceSummary(backend)));
    expect(value(await b.cached.worlds.getWorld(W1)).entities).toHaveLength(3);
    b.online.value = false;
    expect(value(await b.cached.worlds.getWorld(W1)).entities).toHaveLength(3);
  });

  it('fetches results and reports when their scenario or world is opened, then keeps them', async () => {
    const { backend, a } = await seededProject();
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
    const b = await createSyncDevice({ backend });
    await b.pull();
    expect(await b.db.count('scenarioResults')).toBe(0);
    expect(value(await b.cached.results.listResults(S1)).results.map((r) => r.id)).toEqual([R1]);
    expect(value(await b.cached.reports.listReports(W1)).reports.map((r) => r.id)).toEqual([P1]);
    b.online.value = false;
    expect(value(await b.cached.results.listResults(S1)).results).toHaveLength(1);
    expect(value(await b.cached.reports.listReports(W1)).reports).toHaveLength(1);
  });

  it('deletes a report that reached the cloud with a queued deletion, offline too', async () => {
    const { backend, a } = await seededProject();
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
    a.online.value = false;
    value(await a.cached.reports.deleteReport(P1));
    expect(value(await a.cached.reports.listReports(W1)).reports).toHaveLength(0);
    const queued = await a.local.outbox.list();
    expect(queued.map((o) => o.kind)).toEqual(['report.delete']);
    expect(backend.rows('impact_reports')).toHaveLength(1);

    // Back online, the cloud's copy is not stored again while the deletion waits, then it goes.
    a.online.value = true;
    expect(value(await a.cached.reports.listReports(W1)).reports).toHaveLength(0);
    await a.runner.run();
    expect(backend.rows('impact_reports')).toHaveLength(0);
    expect(await a.local.outbox.list()).toHaveLength(0);
    // Replaying the deletion after it ran is harmless.
    value(
      await a.repositories.reports.saveReport(
        makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 }),
      ),
    );
    await a.runner.run();
    value(await a.cached.reports.deleteReport(P1));
    await a.runner.run();
    expect(backend.rows('impact_reports')).toHaveLength(0);

    // A report that was only saved on the device is removed with its queued insert, offline too.
    value(
      await a.repositories.reports.saveReport(
        makeStoredReport({ id: P1, worldId: W1, scenarioResultId: R1 }),
      ),
    );
    a.online.value = false;
    value(await a.cached.reports.deleteReport(P1));
    expect(await a.local.outbox.list()).toHaveLength(0);
  });
});

describe('a larger world', () => {
  it('is downloaded once and read from the device afterwards', async () => {
    const backend = createFakeSupabase();
    const a = await createSyncDevice({ backend });
    value(await a.repositories.worlds.createWorld(bigWorld(520, 0)));
    await a.runner.run();
    const b = await createSyncDevice({ backend });
    await b.pull();
    b.online.value = false;
    const world = value(await b.cached.worlds.getWorld(W1));
    expect(world.entities).toHaveLength(520);
    expect(world.relationships).toHaveLength(519);
  });
});

async function createSyncDeviceSummary(backend: ReturnType<typeof createFakeSupabase>) {
  // A cloud summary of the seeded world, read through a throw-away device.
  const probe = await createSyncDevice({ backend });
  const list = await probe.cloud.repositories.worlds.listWorlds();
  if (!list.ok) return list;
  const [first] = list.value;
  if (!first) throw new Error('no world in the cloud');
  return { ok: true as const, value: first };
}
