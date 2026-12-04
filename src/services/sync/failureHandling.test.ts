import { describe, expect, it } from 'vitest';
import { W1, W2, bigWorld, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase, type FailureSpec } from '../../testing/fakeSupabase';
import { makeWorld } from '../../testing/repository-contract';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import { removeAbandonedUploads } from './abandonedUploads';
import { BACKOFF_CAP_MS, CAPACITY_RETRY_MS, UNKNOWN_ATTEMPTS, backoffMs } from './failure';
import { viewOperations } from '../../state/syncDiagnostics';
import { createSyncRunner } from './runner';
import {
  describeLoss,
  discardOperation,
  listIssues,
  planDiscard,
  retryAll,
  retryOperation,
} from './resolution';

/** A clock the test moves by hand. */
function clock(start = 1_000_000) {
  const c = { t: start };
  return { now: () => c.t, advance: (ms: number) => (c.t += ms), at: () => c.t };
}

const never = (): number => 0.999999;
const failure = (status: number, code: string, message = 'x'): FailureSpec => ({
  status,
  error: { code, message, details: '', hint: '' },
});
const T = (table: string, operation: FailureSpec['operation'], spec: FailureSpec): FailureSpec => ({
  ...spec,
  table,
  ...(operation === undefined ? {} : { operation }),
});

const outbox = (d: SyncDevice) => d.local.outbox.list();
const states = async (d: SyncDevice) =>
  (await outbox(d)).map((o) => [o.kind, o.state, o.blockReason ?? null, o.lastError]);

async function deviceWithWorld(options: { now?: () => number } = {}) {
  const backend = createFakeSupabase();
  const d = await createSyncDevice({ backend, ...options });
  value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
  return { d, backend };
}

describe('backoff', () => {
  it('doubles from one second, stops at five minutes and keeps between half and all of the delay', () => {
    expect(backoffMs(1, never)).toBe(1000);
    expect(backoffMs(2, never)).toBe(2000);
    expect(backoffMs(3, never)).toBe(4000);
    expect(backoffMs(1, () => 0)).toBe(500);
    expect(backoffMs(20, never)).toBe(BACKOFF_CAP_MS);
    expect(backoffMs(20, () => 0)).toBe(BACKOFF_CAP_MS / 2);
    for (let attempts = 1; attempts < 40; attempts++) {
      const ms = backoffMs(attempts);
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(BACKOFF_CAP_MS);
    }
  });
});

describe('transient failures (429, other 5xx)', () => {
  it('keep the operation, wait with a backoff, and finish when the wait is over', async () => {
    const c = clock();
    const { d, backend } = await deviceWithWorld({ now: c.now });
    backend.failNext(T('worlds', 'insert', failure(429, '', 'slow down')));
    const first = await d.runner.run();
    expect(first).toMatchObject({ status: 'retrying', done: 0 });
    const [op] = await outbox(d);
    expect(op).toMatchObject({ kind: 'world.create', state: 'queued', lastError: 'transient' });
    expect(op?.nextAttemptAt).toBeGreaterThan(c.at());
    expect(op?.nextAttemptAt).toBeLessThanOrEqual(c.at() + 1000);
    expect(first.nextAttemptAt).toBe(op?.nextAttemptAt);

    // Inside the wait nothing is sent.
    backend.clearCalls();
    expect(await d.runner.run()).toMatchObject({ status: 'finished', done: 0 });
    expect(backend.calls).toHaveLength(0);

    c.advance(1001);
    expect(await d.runner.run()).toMatchObject({ status: 'finished', done: 4 });
    expect(await outbox(d)).toHaveLength(0);
    expect(backend.rows('worlds')).toHaveLength(1);
  });

  it('lengthen the wait with every failed try, up to five minutes', async () => {
    const c = clock();
    const { d, backend } = await deviceWithWorld({ now: c.now });
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      backend.failNext(T('worlds', 'insert', failure(500, '')));
      await d.runner.run();
      const [op] = await outbox(d);
      waits.push((op?.nextAttemptAt ?? 0) - c.at());
      c.advance(BACKOFF_CAP_MS + 1);
    }
    expect(Math.max(...waits)).toBeLessThanOrEqual(BACKOFF_CAP_MS);
    expect(waits[8]).toBeGreaterThan(waits[0] ?? 0);
    expect(waits.slice(-3).every((w) => w >= BACKOFF_CAP_MS / 2)).toBe(true);
  });

  it('end their wait when the user asks to sync or the browser comes back online', async () => {
    const c = clock();
    const { d, backend } = await deviceWithWorld({ now: c.now });
    backend.failNext(T('worlds', 'insert', failure(429, '')));
    await d.runner.run();
    await d.runner.retryNow();
    expect((await outbox(d))[0]?.nextAttemptAt).toBe(0);
    expect(await d.runner.run()).toMatchObject({ status: 'finished', done: 4 });
  });

  it('end every wait when another operation succeeds', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W2, name: 'Second' })));
    backend.failNext(T('worlds', 'insert', failure(429, '')));
    await d.runner.run();
    expect((await outbox(d))[0]?.nextAttemptAt).toBeGreaterThan(c.at());
    // The second world is independent and goes through while the first one waits.
    const again = await d.runner.run();
    expect(again.done).toBeGreaterThan(0);
    expect((await outbox(d)).every((o) => o.worldId !== W2)).toBe(true);
  });
});

describe('cloud unavailable (outage, paused project)', () => {
  it.each([
    [
      'a lost connection',
      {
        status: 0,
        error: { code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' },
      },
    ],
    ['HTTP 503', failure(503, '')],
    ['a paused project (HTTP 540)', failure(540, '')],
  ])('%s keeps everything, ends the run with cloud_unavailable and backs off', async (_n, spec) => {
    const c = clock();
    const { d, backend } = await deviceWithWorld({ now: c.now });
    backend.failNext(T('worlds', 'insert', spec));
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'cloud_unavailable', done: 0 });
    expect(await states(d)).toContainEqual(['world.create', 'queued', null, 'cloud_unavailable']);
    // The session is not touched and the device still holds the world.
    expect(d.session.getState().status).toBe('authenticated');
    expect(await d.db.get('worlds', W1)).toMatchObject({ id: W1, dirty: true });
  });

  it('lets the outbox grow without loss while the project is away and resume without duplicates', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    // The project is paused for days: every request fails.
    backend.failNext({ ...failure(540, ''), times: 1000 });
    const before = (await outbox(d)).length;
    for (let day = 0; day < 3; day++) {
      value(
        await d.repositories.worlds.updateWorldMetadata(
          W1,
          { name: `Day ${String(day)}` },
          day + 1,
        ),
      );
      expect((await d.runner.run()).status).toBe('cloud_unavailable');
      c.advance(24 * 60 * 60 * 1000);
    }
    expect(before).toBe(0);
    expect(await outbox(d)).toHaveLength(3);
    expect(d.session.getState().status).toBe('authenticated');
    expect(await d.db.get('worlds', W1)).toMatchObject({ name: 'Day 2', dirty: true });

    // The project returns.
    const open = createFakeSupabase({ restore: backend.exportState() });
    const back = await createSyncDevice({ backend: open, now: c.now, factory: d.factory });
    expect(await back.runner.run()).toMatchObject({ status: 'finished', done: 3 });
    expect(open.rows('worlds')).toHaveLength(1);
    expect(open.rows('worlds')[0]).toMatchObject({ name: 'Day 2', revision: 4 });
  });
});

describe('unknown failures', () => {
  it('are retried like transient ones, and fail on the third try', async () => {
    const c = clock();
    const { d, backend } = await deviceWithWorld({ now: c.now });
    for (let i = 1; i <= UNKNOWN_ATTEMPTS; i++) {
      backend.failNext(T('worlds', 'insert', failure(299, 'weird')));
      const summary = await d.runner.run();
      c.advance(BACKOFF_CAP_MS + 1);
      if (i < UNKNOWN_ATTEMPTS) {
        expect(summary.status).toBe('retrying');
        expect((await outbox(d))[0]).toMatchObject({ state: 'queued', attempts: i });
      } else {
        expect(summary.stopped).toBe(1);
      }
    }
    expect((await outbox(d))[0]).toMatchObject({
      kind: 'world.create',
      state: 'failed',
      lastError: 'unknown',
      attempts: UNKNOWN_ATTEMPTS,
    });
  });
});

describe('authentication failures', () => {
  it('pause the outbox, keep every operation and resume for the same user', async () => {
    const { d, backend } = await deviceWithWorld();
    backend.failNext(T('worlds', 'insert', failure(401, 'PGRST301', 'JWT expired')));
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'auth_required', done: 0, stopped: 0 });
    const left = await outbox(d);
    expect(left.length).toBeGreaterThan(0);
    expect(left[0]).toMatchObject({ state: 'queued', lastError: 'auth', attempts: 0 });
    // The diagnostics name the reason: the held operation says "sign in again".
    expect(viewOperations(left, 0)[0]?.reason).toBe('sign_in');
    // Signing in again: the same operations go through.
    expect(await d.runner.run()).toMatchObject({ status: 'finished' });
    expect(await outbox(d)).toHaveLength(0);
    expect(backend.rows('worlds')).toHaveLength(1);
  });
});

describe('capacity', () => {
  const full = (): FailureSpec =>
    failure(405, '25006', 'cannot execute INSERT in a read-only transaction');

  it('blocks the operation with a reason, keeps independent work going and does not retry in a tight loop', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    backend.failNext(T('worlds', 'insert', full()));
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 1 });
    expect(await states(d)).toContainEqual(['world.create', 'blocked', 'capacity', 'capacity']);
    const [op] = await outbox(d);
    expect(op?.nextAttemptAt).toBe(c.at() + CAPACITY_RETRY_MS);
    expect(summary.nextAttemptAt).toBe(c.at() + CAPACITY_RETRY_MS);
    // Its dependants stay in the outbox behind it.
    expect((await outbox(d)).length).toBeGreaterThan(1);

    backend.clearCalls();
    await d.runner.run();
    expect(backend.calls).toHaveLength(0);
  });

  it('is tried again after fifteen minutes, on request, and when another write succeeds', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    backend.failNext(T('worlds', 'insert', full()));
    await d.runner.run();

    c.advance(CAPACITY_RETRY_MS - 1);
    backend.failNext(T('worlds', 'insert', full()));
    await d.runner.run();
    // Not due yet: nothing was sent, so the pending failure is still queued.
    expect((await outbox(d))[0]).toMatchObject({ state: 'blocked', blockReason: 'capacity' });

    // On request.
    await d.runner.retryNow();
    expect(await d.runner.run()).toMatchObject({ stopped: 1 });
    expect((await outbox(d))[0]).toMatchObject({ state: 'blocked' });

    // After the 15 minutes.
    c.advance(CAPACITY_RETRY_MS + 1);
    expect(await d.runner.run()).toMatchObject({ status: 'finished', done: 4 });
    expect(backend.rows('worlds')).toHaveLength(1);
    expect(await outbox(d)).toHaveLength(0);
  });

  it('is released at once when another operation succeeds (a delete frees room)', async () => {
    const c = clock();
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W2, name: 'Second' })));
    value(await d.repositories.worlds.deleteWorld(W1));
    // The first operation in the queue (the new world) hits the limit; the delete behind it succeeds.
    backend.failNext(T('worlds', 'insert', full()));
    const summary = await d.runner.run();
    expect(summary.done).toBeGreaterThan(1);
    expect(await outbox(d)).toHaveLength(0);
    expect(backend.rows('worlds').map((r) => r.id)).toEqual([W2]);
  });

  it('never lets a blocked world be removed for staleness', async () => {
    const c = clock();
    const backend = createFakeSupabase({ now: c.now });
    const d = await createSyncDevice({ backend, now: c.now });
    value(await d.repositories.worlds.createWorld(bigWorld(10, 0)));
    // The world row exists as `uploading`, then the project is full.
    expect((await d.runner.run()).status).toBe('finished');
    value(await d.repositories.worlds.createWorld(bigWorld(10, 0, W2)));
    backend.failNext(T('entities', 'insert', full()));
    await d.runner.run();
    expect((await outbox(d)).some((o) => o.blockReason === 'capacity')).toBe(true);
    c.advance(48 * 60 * 60 * 1000);
    const removed = await removeAbandonedUploads({ local: d.local, cloud: d.cloud, now: c.now });
    expect(removed).toEqual([]);
    expect(backend.rows('worlds').map((r) => r.id)).toContain(W2);
  });
});

describe('requests that are too large', () => {
  it('halve the chunk and finish when a smaller one is accepted', async () => {
    const backend = createFakeSupabase({ maxRequestBytes: 60_000 });
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(500, 0)));
    expect(await d.runner.run()).toMatchObject({ status: 'finished', stopped: 0 });
    expect(backend.rows('entities')).toHaveLength(500);
    expect(await outbox(d)).toHaveLength(0);
  });

  it('are failed with a specific reason when the smallest chunk is refused too', async () => {
    const { d, backend } = await deviceWithWorld();
    backend.failNext({
      ...T('worlds', 'insert', failure(413, '', 'Request Entity Too Large')),
      times: 30,
    });
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 1 });
    expect((await outbox(d))[0]).toMatchObject({ state: 'failed', lastError: 'request_too_large' });
  });
});

describe('permanent failures', () => {
  it('fail the operation with a readable reason; it can be retried', async () => {
    const { d, backend } = await deviceWithWorld();
    backend.failNext(T('worlds', 'insert', failure(403, '42501', 'denied')));
    expect(await d.runner.run()).toMatchObject({ status: 'finished', stopped: 1 });
    const [op] = await outbox(d);
    expect(op).toMatchObject({ state: 'failed', lastError: 'permission_denied' });
    expect(await retryOperation(d.local, op?.seq ?? -1)).toBe(true);
    expect(await d.runner.run()).toMatchObject({ status: 'finished', done: 4 });
    expect(backend.rows('worlds')).toHaveLength(1);
  });

  it('hold back only the operations that depend on them', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'Renamed' }, 1));
    value(await d.repositories.layouts.applyLayout(W1, { a: [1, 2] }, 0));
    backend.failNext(T('worlds', 'update', failure(403, '42501', 'denied')));
    await d.runner.run();
    const kinds = (await states(d)).map(([k, s]) => `${String(k)}:${String(s)}`);
    // The rename failed. The layout of the same world does not wait for a rename.
    expect(kinds).toEqual(['world.update_meta:failed']);
    expect(backend.rows('world_layouts')).toHaveLength(1);
  });

  it('are listed for the user with what waits behind them', async () => {
    const { d, backend } = await deviceWithWorld();
    backend.failNext(T('worlds', 'insert', failure(403, '42501', 'denied')));
    await d.runner.run();
    const issues = await listIssues(d.local);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      kind: 'world.create',
      state: 'failed',
      reason: 'permission_denied',
      waiting: 3,
    });
  });
});

describe('discarding (confirmed) and what it says is lost', () => {
  it('removes the operation, what depends on it and the local world the cloud never had', async () => {
    const { d, backend } = await deviceWithWorld();
    backend.failNext(T('worlds', 'insert', failure(403, '42501', 'denied')));
    await d.runner.run();
    const [op] = await outbox(d);
    const plan = await planDiscard(d.local, op?.seq ?? -1);
    expect(plan?.operations.map((o) => o.kind)).toEqual([
      'world.create',
      'world.upload_entities',
      'world.upload_relationships',
      'world.complete',
    ]);
    expect(plan?.lost).toEqual(['1 new world saved only on this device']);
    // Planning changes nothing.
    expect(await outbox(d)).not.toHaveLength(0);
    expect(await d.db.get('worlds', W1)).toBeDefined();

    await discardOperation(d.local, op?.seq ?? -1);
    expect(await outbox(d)).toHaveLength(0);
    expect(await d.db.get('worlds', W1)).toBeUndefined();
    expect(backend.rows('worlds')).toHaveLength(0);
  });

  it('hands a renamed world back to the cloud version instead of removing it', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1, name: 'Original' })));
    await d.runner.run();
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'Mine' }, 1));
    backend.failNext(T('worlds', 'update', failure(403, '42501', 'denied')));
    await d.runner.run();
    const [op] = await outbox(d);
    await discardOperation(d.local, op?.seq ?? -1);
    expect(await outbox(d)).toHaveLength(0);
    await d.pull();
    expect(await d.db.get('worlds', W1)).toMatchObject({ name: 'Original', dirty: false });
  });

  it('counts a world upload once and names each kind of change', () => {
    const op = (kind: string, payload: unknown = {}) => ({ kind, payload, worldId: W1 }) as never;
    expect(
      describeLoss([
        op('world.create'),
        op('world.upload_entities'),
        op('world.complete'),
        op('layout.apply'),
        op('layout.reset'),
        op('scenario.upsert', { mode: 'create' }),
      ]),
    ).toEqual(['1 new world saved only on this device', '2 layout changes', '1 new scenario']);
  });

  it('retries every failed operation at once', async () => {
    const { d, backend } = await deviceWithWorld();
    backend.failNext(T('worlds', 'insert', failure(403, '42501', 'denied')));
    await d.runner.run();
    expect(await retryAll(d.local)).toBe(1);
    expect(await d.runner.run()).toMatchObject({ done: 4 });
  });
});

describe('a handler that throws', () => {
  it('leaves the operation queued, not in_progress, and tries again; the third failure is shown', async () => {
    const c = clock();
    const { d } = await deviceWithWorld({ now: c.now });
    let calls = 0;
    const runner = createSyncRunner({
      userId: d.userId,
      sessionUserId: () => d.userId,
      cloud: d.cloud,
      now: c.now,
      random: never,
      local: {
        ...d.local,
        markWorldUploaded: () => {
          calls += 1;
          return Promise.reject(new Error('IndexedDB failed'));
        },
      },
    });
    const first = await runner.run();
    expect(first.status).toBe('retrying');
    let left = await outbox(d);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({
      kind: 'world.complete',
      state: 'queued',
      lastError: 'internal',
    });
    for (let i = 0; i < 2; i++) {
      c.advance(BACKOFF_CAP_MS + 1);
      await runner.run();
    }
    left = await outbox(d);
    expect(left[0]).toMatchObject({ state: 'failed', lastError: 'internal' });
    expect(calls).toBe(UNKNOWN_ATTEMPTS);
    // Once the device works again the user retries it and it completes.
    expect(await retryOperation(d.local, left[0]?.seq ?? -1)).toBe(true);
    expect(await d.runner.run()).toMatchObject({ status: 'finished', done: 1 });
  });

  it('is requeued by the next run even when removing the operation failed', async () => {
    const { d } = await deviceWithWorld();
    const [first] = await outbox(d);
    await d.local.outbox.update(first?.seq ?? -1, { state: 'in_progress' });
    await d.runner.run();
    await d.local.outbox
      .update((await outbox(d))[0]?.seq ?? -1, { state: 'in_progress' })
      .catch(() => undefined);
    expect((await d.runner.run()).status).toBe('finished');
    expect(await outbox(d)).toHaveLength(0);
  });
});

describe('deleting a world that has an upload under way', () => {
  it('is not held behind the interrupted upload operation', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(bigWorld(600, 0)));
    const ops = await outbox(d);
    const chunk = ops.find((o) => o.kind === 'world.upload_entities');
    // An upload operation is in flight when the user deletes the world.
    await d.local.outbox.update(chunk?.seq ?? -1, { state: 'in_progress' });
    value(await d.repositories.worlds.deleteWorld(W1));
    expect((await outbox(d)).map((o) => o.kind)).toEqual(['world.upload_entities', 'world.delete']);
    // The upload can no longer read its rows and would fail for good.
    const summary = await d.runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 0 });
    expect(await outbox(d)).toHaveLength(0);
    expect(backend.rows('worlds')).toHaveLength(0);
  });

  it('removes a world that is in the cloud even when an earlier operation of it failed', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.worlds.updateWorldMetadata(W1, { name: 'x' }, 1));
    backend.failNext(T('worlds', 'update', failure(403, '42501', 'denied')));
    await d.runner.run();
    expect((await outbox(d))[0]).toMatchObject({ state: 'failed' });
    value(await d.repositories.worlds.deleteWorld(W1));
    // The failed rename stays until the delete is queued after it; the delete replaces it.
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(await outbox(d)).toHaveLength(0);
  });
});

describe('a corrupt operation', () => {
  it('is quarantined and does not hold back the rest', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    await d.runner.run();
    value(await d.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    value(await d.repositories.layouts.applyLayout(W1, { a: [2, 2] }, 1));
    const [first] = await outbox(d);
    // Damage the first move (it keeps its kind, loses its payload).
    const raw = (await d.db.get('outbox', first?.seq ?? -1)) as Record<string, unknown>;
    await d.db.put('outbox', { ...raw, payload: 'garbage' });
    await d.runner.run();
    expect(await states(d)).toEqual([['layout.apply', 'quarantined', null, 'bad_payload']]);
    expect(backend.rows('world_layouts')[0]).toMatchObject({ positions: { a: [2, 2] } });
  });
});

describe('abandoned uploads', () => {
  it('removes an old upload this account has no copy of, keeps one it still works on', async () => {
    const c = clock();
    const backend = createFakeSupabase({ now: c.now });
    const a = await createSyncDevice({ backend, now: c.now });
    // Device A starts uploading two worlds and gives up: only the rows exist in the cloud.
    for (const id of [W1, W2]) {
      const header = {
        id,
        name: 'W',
        sourceLabel: 's',
        isSynthetic: false,
        schemaVersion: 1 as const,
        flowTypes: [],
        entityCount: 0,
        relationshipCount: 0,
        datasetHash: 'h',
      };
      expect((await a.cloud.uploads.begin(header)).ok).toBe(true);
    }
    // Device B is the same account with a copy of W2 only.
    const b = await createSyncDevice({ backend, now: c.now });
    value(await b.repositories.worlds.createWorld(makeWorld({ id: W2 })));
    c.advance(23 * 60 * 60 * 1000);
    expect(await removeAbandonedUploads({ local: b.local, cloud: b.cloud, now: c.now })).toEqual(
      [],
    );
    c.advance(2 * 60 * 60 * 1000);
    expect(await removeAbandonedUploads({ local: b.local, cloud: b.cloud, now: c.now })).toEqual([
      W1,
    ]);
    expect(backend.rows('worlds').map((r) => r.id)).toEqual([W2]);
  });
});
