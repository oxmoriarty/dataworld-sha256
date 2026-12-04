import { describe, expect, it } from 'vitest';
import { W1, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import { makeWorld } from '../../testing/repository-contract';
import { createSyncDevice } from '../../testing/syncHarness';
import {
  DEVICE_KEPT_LINE,
  DEVICE_KEPT_UNFINISHED_LINE,
  DEVICE_PURGED_LINE,
  DEVICE_QUEUE_STUCK_LINE,
  settleDeviceAfterDeletion,
} from './deviceAfterDeletion';

function recorder(purge: () => Promise<{ ok: boolean }>, clear?: () => Promise<void>) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      clearQueue: async () => {
        calls.push('clear');
        await clear?.();
      },
      purge: async () => {
        calls.push('purge');
        return purge();
      },
    },
  };
}

describe('after Delete all my data, the device', () => {
  it('is purged when the deletion finished, even when the cloud held nothing', async () => {
    const r = recorder(() => Promise.resolve({ ok: true }));
    const out = await settleDeviceAfterDeletion({ complete: true, changedNow: false }, r.deps);
    expect(r.calls).toEqual(['clear', 'purge']);
    expect(out).toMatchObject({ purged: true, queueCleared: true, line: DEVICE_PURGED_LINE });
  });

  it('is purged when the deletion removed something but did not finish', async () => {
    const r = recorder(() => Promise.resolve({ ok: true }));
    await settleDeviceAfterDeletion({ complete: false, changedNow: true }, r.deps);
    expect(r.calls).toEqual(['clear', 'purge']);
  });

  it('keeps its copies, with an empty queue, when the purge does not succeed', async () => {
    for (const purge of [
      () => Promise.resolve({ ok: false }),
      () => Promise.reject(new Error('blocked')),
    ]) {
      const r = recorder(purge);
      const out = await settleDeviceAfterDeletion({ complete: true, changedNow: true }, r.deps);
      expect(out).toMatchObject({ purged: false, queueCleared: true, line: DEVICE_KEPT_LINE });
    }
  });

  it('is not purged when nothing was deleted and the deletion did not finish, but its queue is cleared', async () => {
    const r = recorder(() => Promise.resolve({ ok: true }));
    const out = await settleDeviceAfterDeletion({ complete: false, changedNow: false }, r.deps);
    expect(r.calls).toEqual(['clear']);
    expect(out.line).toBe(DEVICE_KEPT_UNFINISHED_LINE);
  });

  it('says so when even the queue could not be cleared', async () => {
    const r = recorder(
      () => Promise.resolve({ ok: false }),
      () => Promise.reject(new Error('IndexedDB failed')),
    );
    const out = await settleDeviceAfterDeletion({ complete: true, changedNow: false }, r.deps);
    expect(out).toMatchObject({ queueCleared: false, line: DEVICE_QUEUE_STUCK_LINE });
  });

  it('never lets a later sync send the deleted data again when the purge failed', async () => {
    const backend = createFakeSupabase();
    const d = await createSyncDevice({ backend });
    value(await d.repositories.worlds.createWorld(makeWorld({ id: W1 })));
    expect(await d.local.outbox.list()).not.toHaveLength(0);
    await settleDeviceAfterDeletion(
      { complete: true, changedNow: false },
      {
        clearQueue: async () => {
          for (const op of await d.local.outbox.list()) await d.local.outbox.remove(op.seq);
        },
        purge: () => Promise.resolve({ ok: false }),
      },
    );
    await d.runner.run();
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(backend.calls).toHaveLength(0);
  });
});
