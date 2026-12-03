import { describe, expect, it } from 'vitest';
import { canonicalize } from '../../core/events';
import type { NewProvenanceEvent } from '../../core/model/types';
import type { CloudSession } from '../../services/cloud/CloudBackend';
import { deleteAllMyData, type DeleteAllReport } from '../../services/storage/deleteAllData';
import { bigWorld, value, W1, W2 } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER, createFakeCloudBackend } from '../../testing/fakeCloud';
import { eventHashOf, makeEvent } from '../../testing/repository-contract';
import type { CloudErrorClassification } from './classifyCloudError';

// "Delete all my data" on the in-repo fake project, with two namespaced test accounts that share
// one project. The fake restates the migrations' grants and RLS; whether the live project does the
// same is listed in docs/pending-live-checks.md (P16.14).
const T0 = Date.UTC(2026, 0, 1);
const csv = (text: string) => new Blob([text], { type: 'text/csv' });
const E = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BACKUP_A = '0000000a-0000-4000-8000-00000000000a';
const BACKUP_B = '0000000b-0000-4000-8000-00000000000b';

function sealed(n: number, worldId: string | null): NewProvenanceEvent {
  const canonicalJson = canonicalize({ n });
  return {
    ...makeEvent('1'),
    id: E(n),
    worldId,
    canonicalJson,
    eventHash: eventHashOf(canonicalJson),
  };
}

function project() {
  const seen: CloudErrorClassification[] = [];
  const t = createFakeCloudBackend({
    now: () => T0,
    onCloudError: (c) => seen.push(c),
  });
  const session = (userId: string): CloudSession => t.cloud.forUser(userId);
  return { ...t, seen, session };
}

async function populate(
  s: CloudSession,
  userId: string,
  world: string,
  backupId: string,
  base: number,
) {
  value(await s.repositories.worlds.createWorld(bigWorld(3, 0, world)));
  value(
    await s.repositories.scenarios.createScenario({
      id: E(base + 1),
      worldId: world,
      name: 'S',
      changes: [],
      flowTypes: [],
    }),
  );
  const retained = await s.services.sourceFiles.retain(world, [
    { role: 'entities', name: 'entities.csv', file: csv(`id,name\na,${userId}\n`) },
  ]);
  expect(retained[0]?.status).toBe('stored');
  value(await s.repositories.provenance.appendEvent(sealed(base + 2, world)));
  value(await s.repositories.provenance.appendEvent(sealed(base + 3, null)));
  return backupId;
}

function seedBackup(t: ReturnType<typeof project>, userId: string, id: string, worldId: string) {
  const path = `${userId}/${id}.dataworld.json`;
  t.storage.put('backups', path, 'backup', T0 - 10 * 3_600_000);
  t.backend.seed('world_backups', {
    id,
    user_id: userId,
    world_id: worldId,
    world_name: 'W',
    size_bytes: 6,
    sha256: 'a'.repeat(64),
    storage_path: path,
    upload_state: 'uploaded',
  });
}

const run = (s: CloudSession): Promise<DeleteAllReport> =>
  deleteAllMyData({
    files: s.services.userFiles,
    listWorldIds: s.services.listAllWorldIds,
    worlds: s.services.worlds,
    provenance: s.repositories.provenance,
  });

const TABLES = [
  'worlds',
  'entities',
  'relationships',
  'scenarios',
  'provenance_events',
  'source_files',
  'world_backups',
] as const;

const countFor = (t: ReturnType<typeof project>, userId: string) =>
  Object.fromEntries(
    TABLES.map((table) => [
      table,
      t.backend.rows(table).filter((r) => r.user_id === userId).length,
    ]),
  );

async function twoUsers() {
  const t = project();
  const a = t.session(TEST_USER);
  const b = t.session(OTHER_USER);
  await populate(a, 'a', W1, BACKUP_A, 10);
  await populate(b, 'b', W2, BACKUP_B, 50);
  seedBackup(t, TEST_USER, BACKUP_A, W1);
  seedBackup(t, OTHER_USER, BACKUP_B, W2);
  return { t, a, b };
}

describe('Delete all my data', () => {
  it('removes every object and row of the signed-in user and leaves the other user alone', async () => {
    const { t, a } = await twoUsers();
    const beforeB = countFor(t, OTHER_USER);
    expect(countFor(t, TEST_USER).provenance_events).toBe(2);
    expect(t.storage.objects()).toHaveLength(4);

    const report = await run(a);

    expect(report).toMatchObject({
      complete: true,
      objectsRemoved: 2,
      orphans: [],
      worlds: { deleted: 1, failed: 0 },
      backups: { deleted: 1, failed: 0 },
      events: { deleted: 2, failed: 0 },
    });
    expect(Object.values(countFor(t, TEST_USER)).every((n) => n === 0)).toBe(true);
    // Objects of the other user are all still there, and none of the first user's.
    expect(t.storage.objects().every((o) => o.path.startsWith(`${OTHER_USER}/`))).toBe(true);
    expect(t.storage.objects()).toHaveLength(2);
    expect(countFor(t, OTHER_USER)).toEqual(beforeB);
    // The other user can still read everything.
    expect(value(await b(t).repositories.worlds.listWorlds())).toHaveLength(1);
  });

  it('removes the objects before it deletes any row', async () => {
    const { t, a } = await twoUsers();
    t.backend.clearCalls();
    t.storage.clearCalls();
    const order: string[] = [];
    const files = a.services.userFiles;
    await deleteAllMyData({
      files: {
        removeAllObjects: async () => {
          const r = await files.removeAllObjects();
          order.push(`objects:${String(t.storage.objects().length)}`);
          return r;
        },
        removeBackupRows: () => {
          order.push(
            `backups:worlds=${String(t.backend.rows('worlds').filter((r) => r.user_id === TEST_USER).length)}`,
          );
          return files.removeBackupRows();
        },
      },
      listWorldIds: a.services.listAllWorldIds,
      worlds: a.services.worlds,
      provenance: a.repositories.provenance,
    });
    // Only the other user's two objects remain by the time the first row step runs, and the
    // user's own world row was already deleted after the objects.
    expect(order).toEqual(['objects:2', 'backups:worlds=0']);
    expect(t.storage.calls.some((c) => c.operation === 'remove' && c.user === TEST_USER)).toBe(
      true,
    );
  });

  it('reports an object that cannot be removed, still deletes the rows, and names the capacity kind', async () => {
    const { t, a } = await twoUsers();
    t.storage.failNext({
      operation: 'remove',
      times: 10,
      bucket: 'source-csv',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const report = await run(a);
    expect(report.complete).toBe(false);
    expect(report.orphans).toHaveLength(1);
    expect(report.orphans[0]).toContain(`${TEST_USER}/`);
    expect(report.capacity).toBe(true);
    expect(report.worlds.deleted).toBe(1);
    expect(report.events.deleted).toBe(2);
    // the backup object was removed, the csv object stayed, and no row of the user is left
    expect(t.storage.objects().filter((o) => o.path.startsWith(`${TEST_USER}/`))).toHaveLength(1);
    expect(countFor(t, TEST_USER).worlds).toBe(0);
  });

  it('deletes an unfinished upload and a world that listing would skip', async () => {
    const { t, a } = await twoUsers();
    t.backend.seed('worlds', {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      user_id: TEST_USER,
      name: 'half',
      source_label: 'CSV import',
      is_synthetic: false,
      schema_version: 1,
      flow_types: [],
      entity_count: 5,
      relationship_count: 4,
      import_status: 'uploading',
    });
    expect(value(await a.repositories.worlds.listWorlds())).toHaveLength(1);
    const report = await run(a);
    expect(report.worlds).toMatchObject({ deleted: 2, failed: 0 });
    expect(countFor(t, TEST_USER).worlds).toBe(0);
  });

  it('reports a provenance record that could not be deleted and a failed listing', async () => {
    const { t, a } = await twoUsers();
    t.backend.failNext({
      table: 'provenance_events',
      operation: 'delete',
      times: 1,
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const first = await run(a);
    expect(first.complete).toBe(false);
    expect(first.events).toMatchObject({ deleted: 1, failed: 1 });
    // A retry finishes the job.
    const second = await run(a);
    expect(second).toMatchObject({ complete: true, events: { deleted: 1, failed: 0 } });
    expect(countFor(t, TEST_USER).provenance_events).toBe(0);

    t.backend.failNext({
      table: 'worlds',
      operation: 'select',
      times: 5,
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const third = await run(b(t));
    expect(third.worlds.listingFailed).toBe(true);
    expect(third.complete).toBe(false);
  });

  it('never calls anything on the Auth account', async () => {
    const { t, a } = await twoUsers();
    t.backend.clearCalls();
    await run(a);
    const tables = new Set(t.backend.calls.map((c) => c.table));
    expect([...tables].every((x) => !/^(users|auth)/.test(x))).toBe(true);
  });
});

function b(t: ReturnType<typeof project>): CloudSession {
  return t.session(OTHER_USER);
}
