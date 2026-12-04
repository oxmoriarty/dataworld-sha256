/**
 * Stage 4 fault injection (design 5.12, R-17.5 AC7): the cases the failure handling has to survive,
 * each against the fake project with the failure injected by `failNext`. The rule they share: an
 * operation is never lost, nothing is stored twice, and the cloud ends up with the same rows as an
 * undisturbed run.
 */
import { describe, expect, it, vi } from 'vitest';
import { OTHER_USER, TEST_USER } from '../../testing/fakeCloud';
import { W1, bigWorld, expectSameWorld, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase, NETWORK_FAILURE, type FailureSpec } from '../../testing/fakeSupabase';
import { makeEvent, makeScenario, makeWorld } from '../../testing/repository-contract';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import { BACKOFF_CAP_MS } from './failure';
import { createSyncRunner } from './runner';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const E1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const CHANGES = [{ kind: 'set_state', entityKey: 'e000000', state: 'offline' }] as const;
const SLOW = 60_000;

const clock = (start = 5_000_000) => {
  const c = { t: start };
  return { now: () => c.t, advance: (ms: number) => (c.t += ms) };
};
const pg = (status: number, code: string, message = 'x'): FailureSpec => ({
  status,
  error: { code, message, details: '', hint: '' },
});
const outbox = (d: SyncDevice) => d.local.outbox.list();
const kinds = async (d: SyncDevice) => (await outbox(d)).map((o) => o.kind);
const entityInserts = (b: ReturnType<typeof createFakeSupabase>) =>
  b.calls.filter((c) => c.table === 'entities' && c.operation === 'insert' && !c.failed);

vi.setConfig({ testTimeout: SLOW });

describe('network drop in the middle of a chunk', () => {
  it('before the request arrives: the chunk is sent again, the earlier chunks are not', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    const input = bigWorld(600, 100);
    value(await d.repositories.worlds.createWorld(input));
    backend.failNext({
      table: 'entities',
      operation: 'insert',
      after: 1,
      status: 0,
      error: NETWORK_FAILURE,
    });
    expect((await d.runner.run()).status).toBe('cloud_unavailable');
    expect(backend.rows('entities')).toHaveLength(500);
    expect((await outbox(d))[0]).toMatchObject({ kind: 'world.upload_entities', state: 'queued' });
    // The first chunk is confirmed and gone from the queue; the second one is next.
    expect(((await outbox(d))[0]?.payload as { index: number }).index).toBe(1);

    c.advance(BACKOFF_CAP_MS);
    expect((await d.runner.run()).status).toBe('finished');
    expect(backend.rows('entities')).toHaveLength(600);
    expectSameWorld(value(await d.cloud.repositories.worlds.getWorld(W1)), input);
    expect(entityInserts(backend).map((x) => x.rows)).toEqual([500, 100]);
  });

  it('after the request was stored (the answer is lost): the chunk is accepted again without duplicates', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    const input = bigWorld(600, 100);
    value(await d.repositories.worlds.createWorld(input));
    backend.failNext({
      table: 'entities',
      operation: 'insert',
      after: 1,
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    await d.runner.run();
    expect(backend.rows('entities')).toHaveLength(600);
    c.advance(BACKOFF_CAP_MS);
    await d.runner.run();
    expect(backend.rows('entities')).toHaveLength(600);
    expectSameWorld(value(await d.cloud.repositories.worlds.getWorld(W1)), input);
    expect(await outbox(d)).toHaveLength(0);
  });

  it('while the connection never answers: nothing is lost when the page is reopened', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    const input = bigWorld(600, 100);
    value(await d.repositories.worlds.createWorld(input));
    backend.failNext({
      table: 'entities',
      operation: 'insert',
      after: 1,
      status: 0,
      error: NETWORK_FAILURE,
      hang: true,
      commit: true,
    });
    // The run never ends: the tab is closed while the second chunk is in the air.
    void d.runner.run();
    await vi.waitFor(
      () => {
        expect(backend.calls.some((x) => x.failed)).toBe(true);
      },
      { timeout: SLOW },
    );
    expect((await outbox(d))[0]).toMatchObject({
      kind: 'world.upload_entities',
      state: 'in_progress',
    });

    // The page is opened again on the same database: the interrupted operation is requeued.
    const again = await createSyncDevice({ backend, factory: d.factory });
    expect((await again.runner.run()).status).toBe('finished');
    expect(backend.rows('entities')).toHaveLength(600);
    expectSameWorld(value(await again.cloud.repositories.worlds.getWorld(W1)), input);
    expect(await outbox(again)).toHaveLength(0);
  });
});

describe('tab close in the middle of an upload', () => {
  it('resumes from the last confirmed chunk and completes the world once', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    const input = bigWorld(1050, 0);
    value(await d.repositories.worlds.createWorld(input));
    backend.failNext({
      table: 'entities',
      operation: 'insert',
      after: 2,
      status: 0,
      error: NETWORK_FAILURE,
      hang: true,
    });
    void d.runner.run();
    await vi.waitFor(
      () => {
        expect(backend.calls.some((x) => x.failed)).toBe(true);
      },
      { timeout: SLOW },
    );
    expect((await outbox(d))[0]).toMatchObject({ state: 'in_progress' });
    expect(backend.rows('entities')).toHaveLength(1000);
    backend.clearCalls();

    const again = await createSyncDevice({ backend, factory: d.factory });
    await again.runner.run();
    // Only the third chunk, the relationships and the completion were sent in the second session.
    expect(entityInserts(backend).map((x) => x.rows)).toEqual([50]);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });
    expectSameWorld(value(await again.cloud.repositories.worlds.getWorld(W1)), input);
  });
});

describe('session expiry in the middle of a sync', () => {
  it('drops the result of a call that returns after the session ended and sends it again for the same user', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    const input = bigWorld(600, 0);
    value(await d.repositories.worlds.createWorld(input));
    const session = { user: d.userId as string | null };
    const ended = { done: false };
    const runner = createSyncRunner({
      userId: d.userId,
      sessionUserId: () => session.user,
      cloud: d.cloud,
      local: {
        ...d.local,
        // The session ends while the second chunk is on its way.
        readEntityChunk: async (worldId, index, size) => {
          const rows = await d.local.readEntityChunk(worldId, index, size);
          if (index === 1 && !ended.done) {
            ended.done = true;
            session.user = null;
          }
          return rows;
        },
      },
    });
    expect((await runner.run()).status).toBe('no_session');
    const left = await outbox(d);
    expect(left[0]).toMatchObject({ kind: 'world.upload_entities', state: 'queued' });
    // Nothing was thrown away. Signing in again as the same user finishes the job.
    session.user = d.userId;
    expect((await runner.run()).status).toBe('finished');
    expect(backend.rows('entities')).toHaveLength(600);
    expectSameWorld(value(await d.cloud.repositories.worlds.getWorld(W1)), input);
  });

  it('pauses on a refused token, keeps the operations, and resumes after signing in again', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(600, 0)));
    backend.failNext({
      table: 'entities',
      operation: 'insert',
      after: 1,
      ...pg(401, 'PGRST301', 'JWT expired'),
    });
    expect((await d.runner.run()).status).toBe('auth_required');
    const left = await outbox(d);
    expect(left.map((o) => o.state)).not.toContain('failed');
    expect(left[0]).toMatchObject({ kind: 'world.upload_entities', lastError: 'auth' });
    expect((await d.runner.run()).status).toBe('finished');
    expect(backend.rows('entities')).toHaveLength(600);
  });

  it("never sends another user's operation under the new session", async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const runner = createSyncRunner({
      userId: d.userId,
      sessionUserId: () => OTHER_USER,
      cloud: d.cloud,
      local: d.local,
    });
    expect((await runner.run()).status).toBe('no_session');
    expect(backend.calls).toHaveLength(0);
    expect(await outbox(d)).not.toHaveLength(0);
  });
});

describe('permission denial', () => {
  it('fails only the refused operation, names the reason and sends nothing for what depends on it', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    value(await d.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    backend.failNext({ table: 'scenarios', operation: 'insert', ...pg(403, '42501', 'denied') });
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 1 });
    expect((await outbox(d)).map((o) => [o.kind, o.state, o.lastError])).toEqual([
      ['scenario.upsert', 'failed', 'permission_denied'],
    ]);
    expect(backend.rows('provenance_events')).toHaveLength(1);
  });

  it('refuses to take over a world that belongs to another account', async () => {
    const backend = createFakeSupabase();
    const other = await createSyncDevice({ backend, userId: OTHER_USER });
    value(await other.repositories.worlds.createWorld(makeWorld({ id: W1, name: 'Theirs' })));
    await other.runner.run();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1, name: 'Mine' })));
    await d.runner.run();
    expect((await outbox(d))[0]).toMatchObject({ kind: 'world.create', state: 'failed' });
    expect(backend.rows('worlds')[0]).toMatchObject({ name: 'Theirs', user_id: OTHER_USER });
  });
});

describe('capacity rejection', () => {
  const full = (): FailureSpec =>
    pg(405, '25006', 'cannot execute INSERT in a read-only transaction');

  it('blocks mid-upload, keeps the confirmed chunks, and resumes at the next chunk without duplicates', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    const input = bigWorld(1050, 0);
    value(await d.repositories.worlds.createWorld(input));
    backend.failNext({ table: 'entities', operation: 'insert', after: 1, ...full() });
    await d.runner.run();
    expect(backend.rows('entities')).toHaveLength(500);
    const blocked = (await outbox(d)).filter((o) => o.state === 'blocked');
    expect(blocked.map((o) => o.blockReason)).toEqual(['capacity']);
    expect((blocked[0]?.payload as { index: number }).index).toBe(1);

    // The user presses Retry once there is room.
    await d.runner.retryNow();
    await d.runner.run();
    expect(backend.rows('entities')).toHaveLength(1050);
    expectSameWorld(value(await d.cloud.repositories.worlds.getWorld(W1)), input);
    expect(entityInserts(backend).map((x) => x.rows)).toEqual([500, 500, 50]);
  });

  it('is recognised for Storage too, and blocks the file step', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    await d.local.outbox.update(0, {});
    // A delete of a stored file hits the Storage limit.
    const header = {
      id: '77777777-7777-4777-8777-777777777777',
      worldId: W1,
      role: 'entities' as const,
      name: 'e.csv',
      sizeBytes: 3,
      sha256: 'ab'.repeat(32),
    };
    expect((await d.cloud.files.reserve('source_csv', header)).ok).toBe(true);
    d.storage.failNext({
      operation: 'remove',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const removed = await d.cloud.files.remove('source_csv', header.id);
    expect(removed.ok).toBe(false);
    expect(d.cloud.failures?.last()?.class).toBe('capacity');
  });
});

describe('duplicate delivery', () => {
  it('two tabs that push the same queue leave one copy of everything', async () => {
    const backend = createFakeSupabase();
    const a = await createSyncDevice({ backend });
    const input = bigWorld(600, 100);
    value(await a.repositories.worlds.createWorld(input));
    value(
      await a.repositories.scenarios.createScenario(
        makeScenario({ id: S1, worldId: W1, changes: CHANGES }),
      ),
    );
    value(await a.repositories.provenance.appendEvent(makeEvent('1', { id: E1, worldId: W1 })));
    // A second tab of the same browser profile: same database, its own runner.
    const b = await createSyncDevice({ backend, factory: a.factory });
    await Promise.all([a.runner.run(), b.runner.run()]);
    await a.runner.run();
    expect(backend.rows('worlds')).toHaveLength(1);
    expect(backend.rows('entities')).toHaveLength(600);
    expect(backend.rows('relationships')).toHaveLength(699);
    expect(backend.rows('scenarios')).toHaveLength(1);
    expect(backend.rows('provenance_events')).toHaveLength(1);
    expectSameWorld(value(await a.cloud.repositories.worlds.getWorld(W1)), input);
    expect(await outbox(a)).toHaveLength(0);
  });

  it('a scenario update whose answer was lost is not applied twice', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(await d.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    await d.runner.run();
    value(await d.repositories.scenarios.updateScenario(S1, { name: 'Renamed' }, 1));
    backend.failNext({
      table: 'scenarios',
      operation: 'update',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    await d.runner.run();
    expect(backend.rows('scenarios')[0]).toMatchObject({ name: 'Renamed', revision: 2 });
    c.advance(BACKOFF_CAP_MS);
    await d.runner.run();
    expect(backend.rows('scenarios')[0]).toMatchObject({ name: 'Renamed', revision: 2 });
    expect(await outbox(d)).toHaveLength(0);
    expect(await d.db.get('scenarios', S1)).toMatchObject({ revision: 2, dirty: false });
  });

  it('a rename whose answer was lost is not applied twice', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'Renamed' }, 1));
    backend.failNext({
      table: 'worlds',
      operation: 'update',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    await d.runner.run();
    c.advance(BACKOFF_CAP_MS);
    await d.runner.run();
    expect(backend.rows('worlds')[0]).toMatchObject({ name: 'Renamed', revision: 2 });
    expect(await outbox(d)).toHaveLength(0);
  });
});

describe('a request that is too large', () => {
  it('is split until it fits, and later chunks start from the size that worked', async () => {
    const backend = createFakeSupabase({ maxRequestBytes: 40_000 });
    const d = await createSyncDevice({ backend });
    const input = bigWorld(600, 100);
    value(await d.repositories.worlds.createWorld(input));
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 0 });
    expectSameWorld(value(await d.cloud.repositories.worlds.getWorld(W1)), input);
    const refused = backend.calls.filter((x) => x.failed && x.table === 'entities').length;
    // Only the first chunk had to find the size; the later ones reuse it.
    expect(refused).toBeLessThanOrEqual(4);
    expect(await outbox(d)).toHaveLength(0);
  });

  it('ends as failed with a specific reason when even the smallest chunk is refused', async () => {
    const backend = createFakeSupabase({ maxRequestBytes: 10 });
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(100, 0)));
    const summary = await d.runner.run();
    expect(summary.stopped).toBeGreaterThan(0);
    const failed = (await outbox(d)).filter((o) => o.state === 'failed');
    expect(failed[0]).toMatchObject({ lastError: 'request_too_large' });
  });
});

describe('a corrupt outbox record', () => {
  const damage = async (d: SyncDevice, seq: number, change: Record<string, unknown>) => {
    const raw = (await d.db.get('outbox', seq)) as Record<string, unknown>;
    await d.db.put('outbox', { ...raw, ...change });
  };

  it.each([
    ['an unknown kind', { kind: 'world.explode' }, 'unknown_kind'],
    ['a payload that is not an object', { payload: 7 }, 'bad_payload'],
    ['a state nobody knows', { state: 'weird' }, null],
  ])('with %s is quarantined and the rest of the queue goes on', async (_name, change, reason) => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    value(await d.repositories.layouts.applyLayout(W1, { a: [2, 2] }, 1));
    value(await d.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
    const [first] = await outbox(d);
    await damage(d, first?.seq ?? -1, change);
    await d.runner.run();
    const left = await outbox(d);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({
      state: 'quarantined',
      ...(reason ? { lastError: reason } : {}),
    });
    expect(backend.rows('scenarios')).toHaveLength(1);
    expect(backend.rows('world_layouts')[0]).toMatchObject({ positions: { a: [2, 2] } });
  });

  it("with another account's id is quarantined and never sent", async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const [first] = await outbox(d);
    await damage(d, first?.seq ?? -1, { userId: OTHER_USER });
    await d.runner.run();
    expect((await outbox(d))[0]).toMatchObject({
      state: 'quarantined',
      lastError: 'user_mismatch',
    });
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(TEST_USER).not.toBe(OTHER_USER);
  });
});

describe('a project that is unreachable for days', () => {
  it('keeps the session and the device data, lets the outbox grow, and resumes without duplicates', async () => {
    const c = clock();
    const backend = createFakeSupabase({ now: c.now });
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    backend.failNext({ ...pg(540, ''), times: 100_000 });
    const DAY = 24 * 60 * 60 * 1000;
    let queued = 0;
    for (let day = 0; day < 4; day++) {
      value(await d.repositories.layouts.applyLayout(W1, { a: [day, day] }, day));
      value(
        await d.repositories.scenarios.createScenario(
          makeScenario({ id: `c${String(day)}cccccc-cccc-4ccc-8ccc-cccccccccccc`, worldId: W1 }),
        ),
      );
      value(
        await d.repositories.worlds.updateWorldMetadata(
          W1,
          { name: `Day ${String(day)}` },
          day + 1,
        ),
      );
      // The app retries a few times a day, always in vain.
      for (let attempt = 0; attempt < 5; attempt++) {
        expect((await d.runner.run()).status).toBe('cloud_unavailable');
        c.advance(BACKOFF_CAP_MS);
      }
      c.advance(DAY);
      queued += 3;
      expect(await outbox(d)).toHaveLength(queued);
      expect(d.session.getState().status).toBe('authenticated');
    }
    // The device still reads and shows everything.
    expect(value(await d.cached.worlds.getWorld(W1)).name).toBe('Day 3');
    expect(value(await d.cached.scenarios.listScenarios(W1))).toHaveLength(4);
    expect(await kinds(d)).toHaveLength(12);

    // The project comes back: a new session on the same database, with the project's state.
    const back = createFakeSupabase({ restore: backend.exportState(), now: c.now });
    const again = await createSyncDevice({ backend: back, factory: d.factory, now: c.now });
    expect((await again.runner.run()).status).toBe('finished');
    expect(back.rows('scenarios')).toHaveLength(4);
    expect(back.rows('worlds')).toHaveLength(1);
    expect(back.rows('worlds')[0]).toMatchObject({ name: 'Day 3', revision: 5 });
    expect(back.rows('world_layouts')[0]).toMatchObject({ positions: { a: [3, 3] } });
    expect(await outbox(again)).toHaveLength(0);
  });
});
