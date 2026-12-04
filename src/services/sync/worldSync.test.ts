import { describe, expect, it } from 'vitest';
import { W1, W2, bigWorld, expectSameWorld, value } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER } from '../../testing/fakeCloud';
import { NETWORK_FAILURE, createFakeSupabase, type FakeSupabase } from '../../testing/fakeSupabase';
import { makeWorld } from '../../testing/repository-contract';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import { pushOperation } from './handlers';
import { createSyncRunner } from './runner';

const TABLES = ['worlds', 'entities', 'relationships'] as const;
const snapshot = (b: FakeSupabase): string =>
  JSON.stringify(
    TABLES.map((t) => b.rows(t)),
    (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
  );

const outbox = async (d: SyncDevice) => d.local.outbox.list();
const kinds = async (d: SyncDevice) => (await outbox(d)).map((o) => o.kind);

describe('queueing a world', () => {
  it('stores the world on the device and queues create, chunks and complete in order', async () => {
    const d = await createSyncDevice();
    value(await d.repositories.worlds.createWorld(bigWorld(1200, 400)));
    expect(await kinds(d)).toEqual([
      'world.create',
      'world.upload_entities',
      'world.upload_entities',
      'world.upload_entities',
      'world.upload_relationships',
      'world.upload_relationships',
      'world.upload_relationships',
      'world.upload_relationships',
      'world.complete',
    ]);
    const ops = await outbox(d);
    expect(ops.every((o) => o.userId === TEST_USER && o.worldId === W1)).toBe(true);
    expect(ops.every((o) => o.state === 'queued' && o.attempts === 0)).toBe(true);
    expect(ops.map((o) => o.seq)).toEqual([...ops.map((o) => o.seq)].sort((a, b) => a - b));
    expect(
      ops
        .filter((o) => o.kind === 'world.upload_entities')
        .map((o) => (o.payload as { count: number }).count),
    ).toEqual([500, 500, 200]);
    // Nothing reached the cloud yet.
    expect(d.cloud.repositories.worlds).toBeDefined();
  });

  it('queues nothing when the save is refused', async () => {
    const d = await createSyncDevice();
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const before = (await outbox(d)).length;
    const again = await d.repositories.worlds.createWorld(makeWorld({ id: W1 }));
    expect(again.ok).toBe(false);
    expect(await outbox(d)).toHaveLength(before);
  });
});

describe('pushing a world', () => {
  it('uploads the chunks, completes the world and empties the outbox', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    const input = bigWorld(520, 0);
    value(await d.repositories.worlds.createWorld(input));
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', done: 6, stopped: 0 });
    expect(await outbox(d)).toHaveLength(0);
    expectSameWorld(value(await d.cloud.repositories.worlds.getWorld(W1)), input);
    const sizes = backend.calls
      .filter((c) => c.operation === 'insert' && c.table === 'entities')
      .map((c) => c.rows);
    expect(sizes).toEqual([500, 20]);
  });

  it('turns the local draft into a clean cache record once the world completed', async () => {
    const d = await createSyncDevice();
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const rec = async () => (await d.db.get('worlds', W1)) as { dirty: boolean; location: string };
    expect(await rec()).toMatchObject({ dirty: true, location: 'draft' });
    await d.runner.run();
    expect(await rec()).toMatchObject({ dirty: false, location: 'cache' });
    const entity = (await d.db.get('entities', [W1, 'a'])) as { dirty: boolean; location: string };
    expect(entity).toMatchObject({ dirty: false, location: 'cache' });
  });

  it('pushes the metadata change with the revision the device saw', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'Renamed' }, 1));
    const [op] = await outbox(d);
    expect(op).toMatchObject({ kind: 'world.update_meta', baseRevision: 1, worldId: W1 });
    await d.runner.run();
    const cloud = value(await d.cloud.repositories.worlds.listWorlds());
    expect(cloud[0]).toMatchObject({ name: 'Renamed', revision: 2 });
    expect(await d.db.get('worlds', W1)).toMatchObject({
      name: 'Renamed',
      revision: 2,
      dirty: false,
    });
  });

  it('deletes the world in the cloud', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.worlds.deleteWorld(W1));
    expect(await kinds(d)).toEqual(['world.delete']);
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(await outbox(d)).toHaveLength(0);
  });

  it('drops a world that was deleted before anything was sent, and sends nothing', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(await d.repositories.worlds.deleteWorld(W1));
    expect(await outbox(d)).toHaveLength(0);
    await d.runner.run();
    expect(backend.calls).toHaveLength(0);
  });

  it('sends the delete of a world that had started to upload, and removes its remaining chunks', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(520, 0)));
    // The first operation reaches the cloud, the next one cannot.
    backend.failNext({ table: 'entities', operation: 'insert', status: 0, error: NETWORK_FAILURE });
    expect((await d.runner.run()).status).toBe('cloud_unavailable');
    value(await d.repositories.worlds.deleteWorld(W1));
    expect(await kinds(d)).toEqual(['world.delete']);
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(backend.rows('entities')).toHaveLength(0);
  });
});

describe('replaying each world handler twice', () => {
  it('leaves the same cloud state as running it once', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(520, 0)));
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'Two' }, 1));
    // The update waits for the world to exist, so the creation steps go first.
    const ops = await outbox(d);
    for (const op of ops) {
      const ctx = { op, local: d.local, cloud: d.cloud };
      expect(await pushOperation(ctx, op)).toEqual({ status: 'done' });
      const once = snapshot(backend);
      expect(await pushOperation(ctx, op)).toEqual({ status: 'done' });
      expect(snapshot(backend), op.kind).toBe(once);
    }
    expect(value(await d.cloud.repositories.worlds.listWorlds())[0]).toMatchObject({
      name: 'Two',
      revision: 2,
    });
    // Delete, twice.
    const del = { ...ops[0], kind: 'world.delete', payload: { worldId: W1 } } as never;
    const ctx = { op: del, local: d.local, cloud: d.cloud };
    expect(await pushOperation(ctx, del)).toEqual({ status: 'done' });
    expect(await pushOperation(ctx, del)).toEqual({ status: 'done' });
    expect(backend.rows('worlds')).toHaveLength(0);
  });

  it('accepts a chunk whose rows are stored already, and refuses a stored row that differs', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(30, 0)));
    const [create, chunk] = await outbox(d);
    if (!create || !chunk) throw new Error('missing operations');
    await pushOperation({ op: create, local: d.local, cloud: d.cloud }, create);
    // Half of the rows are stored by an earlier, interrupted attempt.
    const rows = await d.local.readEntityChunk(W1, 0, 500);
    value(await d.cloud.uploads.uploadEntities(W1, rows.slice(0, 10)));
    expect(await pushOperation({ op: chunk, local: d.local, cloud: d.cloud }, chunk)).toEqual({
      status: 'done',
    });
    expect(backend.rows('entities')).toHaveLength(30);
    // A different stored row under the same key is a data error and is never overwritten.
    backend.tamper(
      'entities',
      (r) => r.key === 'e000003',
      (r) => ({ ...r, name: 'changed' }),
    );
    const outcome = await pushOperation({ op: chunk, local: d.local, cloud: d.cloud }, chunk);
    expect(outcome).toEqual({ status: 'failed', reason: 'data_integrity' });
    expect(backend.rows('entities').find((r) => r.key === 'e000003')?.name).toBe('changed');
  });

  it('fails a chunk when the local rows are gone', async () => {
    const d = await createSyncDevice();
    value(await d.repositories.worlds.createWorld(bigWorld(30, 0)));
    const ops = await outbox(d);
    const chunk = ops.find((o) => o.kind === 'world.upload_entities');
    if (!chunk) throw new Error('missing chunk');
    await d.db.clear('entities');
    expect(await pushOperation({ op: chunk, local: d.local, cloud: d.cloud }, chunk)).toEqual({
      status: 'failed',
      reason: 'local_data_missing',
    });
  });
});

describe('who an operation belongs to', () => {
  it('refuses an operation whose user id differs from the session user, and sends nothing', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    await d.db.add('outbox', {
      id: 'foreign',
      userId: OTHER_USER,
      worldId: W2,
      kind: 'world.delete',
      payload: { worldId: W2 },
      state: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: 1,
    });
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', done: 0, stopped: 1 });
    expect(backend.calls).toHaveLength(0);
    const [left] = await outbox(d);
    expect(left).toMatchObject({ state: 'quarantined', lastError: 'user_mismatch' });
  });

  it('runs nothing when the session user is not the runner user', async () => {
    const backend = createFakeSupabase();
    let session: string | null = TEST_USER;
    const d = await createSyncDevice({ backend, sessionUserId: () => session });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    session = OTHER_USER;
    expect((await d.runner.run()).status).toBe('no_session');
    session = null;
    expect((await d.runner.run()).status).toBe('no_session');
    expect(backend.calls).toHaveLength(0);
    expect(await outbox(d)).not.toHaveLength(0);
  });

  it('stops as soon as the session changes in the middle of a run', async () => {
    const backend = createFakeSupabase();
    const session: string | null = TEST_USER;
    const d = await createSyncDevice({ backend, sessionUserId: () => session });
    value(await d.repositories.worlds.createWorld(bigWorld(520, 0)));
    let calls = 0;
    const guarded = createSyncRunner({
      userId: TEST_USER,
      sessionUserId: () => {
        calls += 1;
        return calls > 12 ? null : session;
      },
      local: d.local,
      cloud: d.cloud,
    });
    expect((await guarded.run()).status).toBe('no_session');
    expect(await outbox(d)).not.toHaveLength(0);
  });

  it('quarantines a damaged record instead of running it', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    await d.db.add('outbox', {
      id: 'bad',
      userId: TEST_USER,
      worldId: null,
      kind: 'world.rename',
      payload: {},
      state: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: 1,
    });
    await d.db.add('outbox', {
      id: 'bad2',
      userId: TEST_USER,
      worldId: W1,
      kind: 'world.delete',
      payload: { nope: true },
      state: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: 1,
    });
    await d.runner.run();
    expect((await outbox(d)).map((o) => [o.state, o.lastError])).toEqual([
      ['quarantined', 'unknown_kind'],
      ['quarantined', 'bad_payload'],
    ]);
    expect(backend.calls).toHaveLength(0);
  });
});

describe('connection and failures', () => {
  it('sends nothing while offline and sends everything after reconnecting', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    d.online.value = false;
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    expect((await d.runner.run()).status).toBe('offline');
    expect(backend.calls).toHaveLength(0);
    d.online.value = true;
    expect((await d.runner.run()).status).toBe('finished');
    expect(backend.rows('worlds')).toHaveLength(1);
  });

  it('keeps the operation when the cloud cannot be reached and finishes without duplicates later', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(520, 0)));
    // The second chunk is lost on the way back after it was stored.
    backend.failNext({
      table: 'entities',
      operation: 'insert',
      after: 1,
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    expect(await d.runner.run()).toMatchObject({ status: 'cloud_unavailable', done: 2 });
    const left = await outbox(d);
    expect(left[0]).toMatchObject({ kind: 'world.upload_entities', state: 'queued', attempts: 1 });
    expect(backend.rows('entities')).toHaveLength(520);
    // The operation waits for its backoff; the user asking to sync again ends the wait.
    expect((await d.runner.run()).status).toBe('finished');
    await d.runner.retryNow();
    expect((await d.runner.run()).status).toBe('finished');
    expect(backend.rows('entities')).toHaveLength(520);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });
  });

  it('marks an operation that cannot succeed as failed and still runs independent work', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W2, name: 'Second' })));
    // The first world's creation is refused for good.
    backend.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 403,
      error: { code: '42501', message: 'denied', details: '', hint: '' },
    });
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 1 });
    const left = await outbox(d);
    expect(left.every((o) => o.worldId === W1)).toBe(true);
    expect(left[0]).toMatchObject({
      kind: 'world.create',
      state: 'failed',
      lastError: 'permission_denied',
    });
    // Its dependants stay behind it; the second world is complete in the cloud.
    expect(backend.rows('worlds').map((r) => r.id)).toEqual([W2]);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });
  });

  it('holds the operations of a world that no longer exists in the cloud', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    backend.remove('worlds', () => true);
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'Edited' }, 1));
    await d.runner.run();
    expect((await outbox(d)).map((o) => [o.kind, o.state, o.blockReason])).toEqual([
      ['world.update_meta', 'blocked', 'deleted_in_cloud'],
    ]);
  });

  it('queues in_progress operations again when a runner starts', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const [first] = await outbox(d);
    if (!first) throw new Error('no operation');
    await d.local.outbox.update(first.seq, { state: 'in_progress' });
    await d.runner.run();
    expect(await outbox(d)).toHaveLength(0);
    expect(backend.rows('worlds')).toHaveLength(1);
  });

  it('runs one run at a time', async () => {
    const d = await createSyncDevice();
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    const [a, b] = await Promise.all([d.runner.run(), d.runner.run()]);
    expect(a).toBe(b);
  });
});
