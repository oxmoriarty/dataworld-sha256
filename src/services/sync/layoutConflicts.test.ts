import { describe, expect, it } from 'vitest';
import { differingNodes } from '../../core/layout';
import { W1, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import { makeWorld } from '../../testing/repository-contract';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import { issueReason } from './issueWording';
import { createSyncRunner } from './runner';
import { dependantsOf, retryOperation } from './resolution';

/** Two devices of one account, both holding the world with no stored layout. */
async function twoDevices() {
  const backend = createFakeSupabase();
  const a = await createSyncDevice({ backend });
  value(await a.repositories.worlds.createWorld(makeWorld({ id: W1 })));
  await a.runner.run();
  const b = await createSyncDevice({ backend });
  await b.pull();
  return { backend, a, b };
}

const cloudLayout = (d: SyncDevice) => d.cloud.repositories.layouts.getLayout(W1);
const localLayout = async (d: SyncDevice) => value(await d.cached.layouts.getLayout(W1));

describe('layout edits on two devices', () => {
  it('keep both when different nodes were moved', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    // Device B has not seen device A's save: its layout is still revision 0.
    value(await b.repositories.layouts.applyLayout(W1, { b: [2, 2] }, 0));
    await a.runner.run();
    await b.runner.run();
    const cloud = value(await cloudLayout(a));
    expect(cloud.positions).toEqual({ a: [1, 1], b: [2, 2] });
    expect(cloud.revision).toBe(2);
    // Device B shows the merged layout, device A after its next pull.
    expect((await localLayout(b)).positions).toEqual({ a: [1, 1], b: [2, 2] });
    await a.pull();
    expect((await localLayout(a)).positions).toEqual({ a: [1, 1], b: [2, 2] });
    expect(await b.local.outbox.list()).toHaveLength(0);
  });

  it('give the node to the save the server accepted later, and keep the earlier value for one step', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    value(await b.repositories.layouts.applyLayout(W1, { a: [9, 9] }, 0));
    await a.runner.run();
    await b.runner.run();
    const cloud = value(await cloudLayout(a));
    expect(cloud.positions).toEqual({ a: [9, 9] });
    expect(cloud.previous?.positions).toEqual({ a: [1, 1] });

    // Device B restores the previous layout: the earlier value is back, and only one step is kept.
    const mine = await localLayout(b);
    expect(mine.previous).toBeDefined();
    expect(differingNodes(mine.positions, mine.previous?.positions ?? {})).toEqual(['a']);
    value(await b.repositories.layouts.restorePreviousLayout(W1, mine.revision));
    await b.runner.run();
    const restored = value(await cloudLayout(a));
    expect(restored.positions).toEqual({ a: [1, 1] });
    expect(restored.revision).toBe(cloud.revision + 1);
    // A second restore undoes the first; nothing older exists.
    expect(restored.previous?.positions).toEqual({ a: [9, 9] });
  });

  it('rebase a device that was offline through several saves of the other device', async () => {
    const { a, b } = await twoDevices();
    value(await b.repositories.layouts.applyLayout(W1, { c: [7, 7] }, 0));
    for (let i = 1; i <= 4; i++) {
      value(await a.repositories.layouts.applyLayout(W1, { a: [i, i], b: [i, 0] }, i - 1));
      await a.runner.run();
    }
    expect(value(await cloudLayout(a)).revision).toBe(4);
    await b.runner.run();
    const cloud = value(await cloudLayout(a));
    expect(cloud.positions).toEqual({ a: [4, 4], b: [4, 0], c: [7, 7] });
    // One accepted write on top of the four: no revision skipped, nothing of device A overwritten.
    expect(cloud.revision).toBe(5);
    expect((await localLayout(b)).positions).toEqual(cloud.positions);
  });

  it('are merged into a layout that another device reset', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    await a.runner.run();
    await b.pull();
    value(await a.repositories.layouts.resetLayout(W1, 1));
    await a.runner.run();
    value(await b.repositories.layouts.applyLayout(W1, { b: [3, 3] }, 1));
    await b.runner.run();
    expect(value(await cloudLayout(a)).positions).toEqual({ b: [3, 3] });
  });

  it('are taken from the account by a device with nothing queued', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    await a.runner.run();
    await b.pull();
    expect((await localLayout(b)).positions).toEqual({ a: [1, 1] });
  });

  it('are not overwritten by a pull while this device has unsent moves', async () => {
    const { a, b } = await twoDevices();
    value(await a.repositories.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    await a.runner.run();
    value(await b.repositories.layouts.applyLayout(W1, { b: [2, 2] }, 0));
    await b.pull();
    expect((await localLayout(b)).positions).toEqual({ b: [2, 2] });
    await b.runner.run();
    expect((await localLayout(b)).positions).toEqual({ a: [1, 1], b: [2, 2] });
  });
});

describe('a layout that keeps changing', () => {
  /** Another device saves between the read and every write, for as long as `racing.on`. */
  function racingCloud(d: SyncDevice, racing: { on: boolean; writes: number }) {
    const real = d.cloud.repositories.layouts;
    return {
      ...d.cloud,
      repositories: {
        ...d.cloud.repositories,
        layouts: {
          ...real,
          applyLayout: async (w: string, moves: never, rev: number) => {
            if (racing.on) {
              racing.writes += 1;
              value(await real.applyLayout(w, { c: [racing.writes, racing.writes] }, rev));
            }
            return real.applyLayout(w, moves, rev);
          },
        },
      },
    };
  }

  it('stops after three attempts with "Layout changed elsewhere", loses no move, and merges on the next sync', async () => {
    const { b } = await twoDevices();
    const racing = { on: true, writes: 0 };
    const runner = createSyncRunner({
      userId: b.userId,
      sessionUserId: () => b.userId,
      local: b.local,
      cloud: racingCloud(b, racing),
    });
    value(await b.repositories.layouts.applyLayout(W1, { a: [5, 5] }, 0));
    const summary = await runner.run();
    expect(summary).toMatchObject({ status: 'finished', stopped: 1 });
    expect(racing.writes).toBe(3);
    const [op] = await b.local.outbox.list();
    expect(op).toMatchObject({
      kind: 'layout.apply',
      state: 'failed',
      lastError: 'layout_changed_elsewhere',
    });
    expect(
      issueReason({ reason: op?.lastError ?? null, blockReason: null, state: 'failed' }),
    ).toContain('Layout changed elsewhere. Reload to merge');
    // The move is still on the device and in the outbox.
    expect((await localLayout(b)).positions).toMatchObject({ a: [5, 5] });
    expect(op?.payload).toMatchObject({ localMoves: { a: [5, 5] } });
    // Later layout moves wait behind it, in order.
    value(
      await b.repositories.layouts.applyLayout(W1, { b: [6, 6] }, (await localLayout(b)).revision),
    );
    expect(dependantsOf(op?.seq ?? -1, await b.local.outbox.list())).toHaveLength(1);

    // "Reload": the next sync the user asks for puts both moves on top of the newest layout.
    racing.on = false;
    await runner.retryNow();
    expect((await runner.run()).status).toBe('finished');
    const cloud = value(await cloudLayout(b));
    expect(cloud.positions).toMatchObject({ a: [5, 5], b: [6, 6], c: [3, 3] });
    expect(await b.local.outbox.list()).toHaveLength(0);
  });

  it('can also be retried by hand', async () => {
    const { b } = await twoDevices();
    const racing = { on: true, writes: 0 };
    const runner = createSyncRunner({
      userId: b.userId,
      sessionUserId: () => b.userId,
      local: b.local,
      cloud: racingCloud(b, racing),
    });
    value(await b.repositories.layouts.applyLayout(W1, { a: [5, 5] }, 0));
    await runner.run();
    racing.on = false;
    const [op] = await b.local.outbox.list();
    expect(await retryOperation(b.local, op?.seq ?? -1)).toBe(true);
    await runner.run();
    expect(value(await cloudLayout(b)).positions).toMatchObject({ a: [5, 5] });
  });
});
