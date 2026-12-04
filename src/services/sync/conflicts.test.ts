import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { W1, value } from '../../testing/cloudWorldFixtures';
import { createFakeSupabase } from '../../testing/fakeSupabase';
import { makeScenario, makeWorld } from '../../testing/repository-contract';
import { createSyncDevice, type SyncDevice } from '../../testing/syncHarness';
import {
  copyName,
  listRevisionConflicts,
  loadConflictView,
  resolveRevisionConflict,
  type ConflictChoice,
} from './conflicts';
import { listIssues } from './resolution';

const S1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const COPY = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';

/** Two devices of one account, both holding the world and one scenario at revision 1. */
async function twoDevices() {
  const backend = createFakeSupabase();
  const a = await createSyncDevice({ backend });
  value(await a.repositories.worlds.createWorld(makeWorld({ id: W1, name: 'Original' })));
  value(await a.repositories.scenarios.createScenario(makeScenario({ id: S1, worldId: W1 })));
  await a.runner.run();
  const b = await createSyncDevice({ backend });
  await b.pull();
  return { backend, a, b };
}

const first = async (d: SyncDevice) => {
  const [conflict] = await listRevisionConflicts(d.local);
  if (!conflict) throw new Error('no conflict');
  return conflict;
};

const deps = (d: SyncDevice, newId?: () => string) => ({
  local: d.local,
  device: d.repositories,
  cloud: d.cloud.repositories,
  ...(newId ? { newId } : {}),
});

async function settle(d: SyncDevice, choice: ConflictChoice, newId?: () => string) {
  const conflict = await first(d);
  const view = await loadConflictView(deps(d, newId), conflict);
  if (!view) throw new Error('no view');
  const result = await resolveRevisionConflict(
    deps(d, newId),
    conflict.seq,
    choice,
    view.cloudRevision,
  );
  return { view, result };
}

describe('world metadata conflicts', () => {
  async function renamedTwice() {
    const t = await twoDevices();
    value(await t.a.repositories.worlds.updateWorldMetadata(W1, { name: 'From A' }, 1));
    await t.a.runner.run();
    value(await t.b.repositories.worlds.updateWorldMetadata(W1, { name: 'From B' }, 1));
    expect(await t.b.runner.run()).toMatchObject({ status: 'finished', stopped: 1 });
    return t;
  }

  it('holds the change, changes nothing in the account, and offers both versions', async () => {
    const { backend, b } = await renamedTwice();
    expect(backend.rows('worlds')[0]).toMatchObject({ name: 'From A', revision: 2 });
    const [held] = await b.local.outbox.list();
    expect(held).toMatchObject({
      kind: 'world.update_meta',
      state: 'blocked',
      blockReason: 'revision_conflict',
      lastError: 'revision_mismatch',
    });
    const view = await loadConflictView(deps(b), await first(b));
    expect(view).toMatchObject({
      subject: 'world',
      name: 'From B',
      cloudRevision: 2,
      canKeepBoth: false,
    });
    expect(view?.fields[0]).toEqual({
      label: 'Name',
      mine: 'From B',
      cloud: 'From A',
      differs: true,
    });
    expect(view?.fields[2]?.differs).toBe(false);
    // The record is not "failed" and not offered for a plain retry.
    expect((await listIssues(b.local))[0]).toMatchObject({
      state: 'blocked',
      blockReason: 'revision_conflict',
    });
  });

  it('"Keep mine" sends this device\'s change on top of the account\'s revision', async () => {
    const { backend, b } = await renamedTwice();
    expect((await settle(b, 'mine')).result).toEqual({ ok: true });
    await b.runner.run();
    expect(backend.rows('worlds')[0]).toMatchObject({ name: 'From B', revision: 3 });
    expect(await b.local.outbox.list()).toHaveLength(0);
    expect(await b.db.get('worlds', W1)).toMatchObject({
      name: 'From B',
      revision: 3,
      dirty: false,
    });
  });

  it('"Keep mine" writes only the fields this device changed', async () => {
    const t = await twoDevices();
    value(await t.a.repositories.worlds.updateWorldMetadata(W1, { description: 'From A' }, 1));
    await t.a.runner.run();
    value(await t.b.repositories.worlds.updateWorldMetadata(W1, { name: 'From B' }, 1));
    await t.b.runner.run();
    await settle(t.b, 'mine');
    await t.b.runner.run();
    expect(t.backend.rows('worlds')[0]).toMatchObject({
      name: 'From B',
      description: 'From A',
      revision: 3,
    });
  });

  it('"Use cloud version" drops this device\'s change and takes the account\'s name', async () => {
    const { backend, b } = await renamedTwice();
    expect((await settle(b, 'cloud')).result).toEqual({ ok: true });
    expect(await b.local.outbox.list()).toHaveLength(0);
    await b.pull();
    expect(await b.db.get('worlds', W1)).toMatchObject({
      name: 'From A',
      revision: 2,
      dirty: false,
    });
    expect(backend.rows('worlds')[0]).toMatchObject({ name: 'From A', revision: 2 });
  });

  it('sends every held change in order after "Keep mine"', async () => {
    const t = await twoDevices();
    value(await t.a.repositories.worlds.updateWorldMetadata(W1, { name: 'From A' }, 1));
    await t.a.runner.run();
    value(await t.b.repositories.worlds.updateWorldMetadata(W1, { name: 'B one' }, 1));
    value(await t.b.repositories.worlds.updateWorldMetadata(W1, { name: 'B two' }, 2));
    await t.b.runner.run();
    // The second change waits behind the first.
    expect((await t.b.local.outbox.list()).map((o) => o.state)).toEqual(['blocked', 'queued']);
    await settle(t.b, 'mine');
    await t.b.runner.run();
    expect(t.backend.rows('worlds')[0]).toMatchObject({ name: 'B two', revision: 4 });
    expect(await t.b.local.outbox.list()).toHaveLength(0);
  });

  it('asks again when the account moved on while the dialog was open', async () => {
    const { a, b, backend } = await renamedTwice();
    const { view } = await settle(b, 'mine');
    // Before the held change was sent again, device A saved another name.
    value(await a.repositories.worlds.updateWorldMetadata(W1, { name: 'From A again' }, 2));
    await a.runner.run();
    expect(view.cloudRevision).toBe(2);
    await b.runner.run();
    expect(backend.rows('worlds')[0]).toMatchObject({ name: 'From A again', revision: 3 });
    expect((await listRevisionConflicts(b.local))[0]?.id).toBe(W1);
  });

  it("does not hold up the world's other work", async () => {
    const { backend, b } = await renamedTwice();
    value(await b.repositories.layouts.applyLayout(W1, { a: [4, 4] }, 0));
    await b.runner.run();
    expect(backend.rows('world_layouts')[0]).toMatchObject({ positions: { a: [4, 4] } });
    expect((await b.local.outbox.list()).map((o) => o.kind)).toEqual(['world.update_meta']);
  });

  it('is not a conflict when the account already holds the same change', async () => {
    const t = await twoDevices();
    value(await t.a.repositories.worlds.updateWorldMetadata(W1, { name: 'Same' }, 1));
    await t.a.runner.run();
    value(await t.b.repositories.worlds.updateWorldMetadata(W1, { name: 'Same' }, 1));
    expect(await t.b.runner.run()).toMatchObject({ stopped: 0 });
    expect(await t.b.local.outbox.list()).toHaveLength(0);
  });
});

describe('scenario conflicts', () => {
  async function editedTwice() {
    const t = await twoDevices();
    value(await t.a.repositories.scenarios.updateScenario(S1, { name: 'A scenario' }, 1));
    await t.a.runner.run();
    value(await t.b.repositories.scenarios.updateScenario(S1, { name: 'B scenario' }, 1));
    await t.b.runner.run();
    return t;
  }

  it('holds the change and shows both versions, with "Keep both"', async () => {
    const { b } = await editedTwice();
    const view = await loadConflictView(deps(b), await first(b));
    expect(view).toMatchObject({
      subject: 'scenario',
      name: 'B scenario',
      cloudRevision: 2,
      canKeepBoth: true,
    });
    expect(view?.fields[0]).toEqual({
      label: 'Name',
      mine: 'B scenario',
      cloud: 'A scenario',
      differs: true,
    });
  });

  it('"Keep mine" sets this device\'s name at the next revision', async () => {
    const { backend, b } = await editedTwice();
    await settle(b, 'mine');
    await b.runner.run();
    expect(backend.rows('scenarios')[0]).toMatchObject({ name: 'B scenario', revision: 3 });
    expect(await b.db.get('scenarios', S1)).toMatchObject({
      name: 'B scenario',
      revision: 3,
      dirty: false,
    });
  });

  it('"Use cloud version" takes the account\'s scenario', async () => {
    const { backend, b } = await editedTwice();
    await settle(b, 'cloud');
    await b.pull();
    expect(value(await b.cached.scenarios.getScenario(S1))).toMatchObject({
      name: 'A scenario',
      revision: 2,
    });
    expect(backend.rows('scenarios')).toHaveLength(1);
  });

  it('"Keep both" saves this device\'s version as a copy and takes the account\'s original', async () => {
    const { backend, b } = await editedTwice();
    expect((await settle(b, 'both', () => COPY)).result).toEqual({ ok: true });
    await b.runner.run();
    await b.pull();
    const rows = backend.rows('scenarios');
    expect(rows.map((r) => [r.id, r.name]).sort()).toEqual(
      [
        [S1, 'A scenario'],
        [COPY, 'B scenario (my copy)'],
      ].sort(),
    );
    expect(await b.local.outbox.list()).toHaveLength(0);
    expect(value(await b.cached.scenarios.getScenario(S1)).name).toBe('A scenario');
  });

  it('"Keep both" changes nothing when the copy cannot be saved', async () => {
    const { b } = await editedTwice();
    const conflict = await first(b);
    const result = await resolveRevisionConflict(
      deps(b, () => ''),
      conflict.seq,
      'both',
      2,
    );
    expect(result).toEqual({ ok: false, reason: 'copy_failed' });
    expect(await listRevisionConflicts(b.local)).toHaveLength(1);
    expect(value(await b.cached.scenarios.getScenario(S1)).name).toBe('B scenario');
  });

  it('keeps names within the limit when copying', () => {
    expect(copyName('x'.repeat(200))).toHaveLength(120);
    expect(copyName('Plan')).toBe('Plan (my copy)');
  });
});

describe('no client clock decides a conflict', () => {
  it('is read nowhere in the conflict path', () => {
    const files = [
      'src/services/sync/conflicts.ts',
      'src/services/sync/handlers/world.ts',
      'src/services/sync/handlers/records.ts',
      'src/services/sync/handlers/layout.ts',
      'src/services/layout/saveLayout.ts',
      'src/core/layout/merge.ts',
      'src/app/sync/ConflictDialog.tsx',
    ];
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(text, file).not.toMatch(
        /Date\.now|new Date|performance\.now|\.now\(\)|createdAt|updatedAt|updated_at/,
      );
    }
  });
});
