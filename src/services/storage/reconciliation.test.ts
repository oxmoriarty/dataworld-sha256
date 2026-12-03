import { describe, expect, it } from 'vitest';
import { createStoredFilesGateway, createFilesCtx } from '../../adapters/cloud/cloudStoredFiles';
import { bigWorld, W1, value } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER, createFakeCloudWithFiles } from '../../testing/fakeCloud';
import { GRACE_PERIOD_MS, type Finding } from './reconciliation';

// "Check stored files" against the in-repo fakes (P16.11). Live two-user behaviour is in
// docs/pending-live-checks.md.
const T0 = Date.UTC(2026, 0, 1, 12);
const HOUR = GRACE_PERIOD_MS;
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const id = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

/** The fake clock is the time of row and object creation; `now` of a check is passed separately. */
function setup(createdAt = T0) {
  const t = createFakeCloudWithFiles({ now: () => createdAt });
  const checker = t.files.storedFiles;
  return { ...t, checker };
}

async function ready(t: ReturnType<typeof setup>, world = W1) {
  value(await t.repos.worlds.createWorld(bigWorld(2, 0, world)));
}

/** A `source_files` row in the given state, as an interrupted upload would leave it. */
async function row(
  t: ReturnType<typeof setup>,
  n: number,
  state: 'reserved' | 'uploaded',
  sha = SHA_A,
  user = TEST_USER,
  world = W1,
) {
  const db = t.backend.client(user);
  const r = await db.from('source_files').insert({
    id: id(n),
    world_id: world,
    role: 'entities',
    original_name: 'e.csv',
    size_bytes: 10,
    sha256: sha,
    storage_path: `${user}/${world}/${id(n)}.csv`,
  });
  expect(r.error).toBeNull();
  if (state === 'uploaded') {
    await db.from('source_files').update({ upload_state: 'uploaded' }).eq('id', id(n));
  }
  return `${user}/${world}/${id(n)}.csv`;
}

const kinds = (fs: readonly Finding[]) => fs.map((f) => f.kind).sort();

describe('check: classification', () => {
  it('finds a reserved row without an object once it is older than the grace period', async () => {
    const t = setup();
    await ready(t);
    await row(t, 1, 'reserved');
    const report = value(await t.checker.check({ now: T0 + HOUR }));
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      kind: 'reserved_without_object',
      action: 'delete_row',
      store: 'source_csv',
      rowId: id(1),
    });
  });

  it('skips a reserved row younger than the grace period', async () => {
    const t = setup();
    await ready(t);
    await row(t, 1, 'reserved');
    const report = value(await t.checker.check({ now: T0 + HOUR - 1 }));
    expect(report.findings).toEqual([]);
    expect(report.withinGrace).toBe(1);
  });

  it('skips a reserved row that this device still has an operation for, and treats a throw as yes', async () => {
    const t = setup();
    await ready(t);
    await row(t, 1, 'reserved');
    await row(t, 2, 'reserved', SHA_B);
    const report = value(
      await t.checker.check({
        now: T0 + 2 * HOUR,
        hasPendingOperation: (fileId) => {
          if (fileId === id(2)) throw new Error('outbox unreadable');
          return fileId === id(1);
        },
      }),
    );
    expect(report.findings).toEqual([]);
    expect(report.pendingHere).toBe(2);
  });

  it('finds an object with no row once it is older than the grace period, and skips a young one', async () => {
    const t = setup();
    await ready(t);
    const old = `${TEST_USER}/${W1}/${id(7)}.csv`;
    const young = `${TEST_USER}/${W1}/${id(8)}.csv`;
    t.storage.put('source-csv', old, 'x', T0);
    t.storage.put('source-csv', young, 'x', T0 + HOUR);
    const report = value(await t.checker.check({ now: T0 + HOUR }));
    expect(report.findings.map((f) => [f.kind, f.path])).toEqual([['object_without_row', old]]);
    expect(report.withinGrace).toBe(1);
  });

  it('treats an object at exactly the grace age as old enough, and one a millisecond younger as young', async () => {
    const t = setup();
    t.storage.put('backups', `${TEST_USER}/${id(1)}.dataworld.json`, 'x', T0);
    t.storage.put('backups', `${TEST_USER}/${id(2)}.dataworld.json`, 'x', T0 + 1);
    const report = value(await t.checker.check({ now: T0 + HOUR }));
    expect(report.findings).toHaveLength(1);
    expect(report.withinGrace).toBe(1);
  });

  it('finds a row marked uploaded whose object is missing, with no grace period', async () => {
    const t = setup();
    await ready(t);
    await row(t, 1, 'uploaded');
    const report = value(await t.checker.check({ now: T0 }));
    expect(report.findings[0]).toMatchObject({
      kind: 'uploaded_missing_object',
      action: 'delete_row',
    });
  });

  it('finds a reserved row whose object exists (upload done, marking lost)', async () => {
    const t = setup();
    await ready(t);
    const path = await row(t, 1, 'reserved');
    t.storage.put('source-csv', path, 'x', T0);
    const report = value(await t.checker.check({ now: T0 + HOUR }));
    expect(report.findings[0]).toMatchObject({
      kind: 'reserved_with_object',
      action: 'mark_uploaded',
    });
    // within the grace period the same state is left alone
    expect(value(await t.checker.check({ now: T0 + 10 })).findings).toEqual([]);
  });

  it('reports nothing for consistent files, and counts what it looked at', async () => {
    const t = setup();
    await ready(t);
    const path = await row(t, 1, 'uploaded');
    t.storage.put('source-csv', path, 'x', T0);
    const report = value(await t.checker.check({ now: T0 + 5 * HOUR }));
    expect(report).toMatchObject({ findings: [], rowsChecked: 1, objectsChecked: 1 });
  });

  it('checks both buckets and pages through a long listing', async () => {
    const t = setup();
    for (let i = 0; i < 130; i += 1) {
      t.storage.put('backups', `${TEST_USER}/${id(i + 1)}.dataworld.json`, 'x', T0);
    }
    const report = value(await t.checker.check({ now: T0 + HOUR }));
    expect(report.objectsChecked).toBe(130);
    expect(report.findings).toHaveLength(130);
    expect(report.findings.every((f) => f.store === 'backup')).toBe(true);
  });

  it('never acts on a listing entry that fails the own-folder guard', async () => {
    const t = setup();
    await ready(t);
    t.storage.put('source-csv', `${TEST_USER}/${W1}/${id(1)}.csv`, 'x', T0);
    // names the guard refuses: hidden placeholder, a dot segment, an encoded separator
    t.storage.put('source-csv', `${TEST_USER}/${W1}/.emptyFolderPlaceholder`, '', T0);
    t.storage.put('source-csv', `${TEST_USER}/${W1}/%2e%2e`, 'x', T0);
    const report = value(await t.checker.check({ now: T0 + HOUR }));
    expect(report.ignored).toBe(2);
    expect(report.findings.map((f) => f.path)).toEqual([`${TEST_USER}/${W1}/${id(1)}.csv`]);
  });

  it('returns the error and no findings when a listing fails', async () => {
    const t = setup();
    t.storage.failNext({
      operation: 'list',
      error: { name: 'StorageApiError', message: 'x', status: 503, statusCode: '503' },
    });
    expect((await t.checker.check({ now: T0 })).ok).toBe(false);
  });
});

describe('check: own prefix only (two users)', () => {
  it('never lists, reads or changes the other user’s rows and objects', async () => {
    const a = setup();
    await ready(a);
    const b0 = createFakeCloudWithFiles({
      now: () => T0,
      userId: OTHER_USER,
      backend: a.backend,
      storage: a.storage,
    });
    const b = { ...b0, checker: b0.files.storedFiles };
    value(await b.repos.worlds.createWorld(bigWorld(2, 0, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')));
    // B has an old reserved row and an old orphan object; A has none of either
    await row(b, 5, 'reserved', SHA_B, OTHER_USER, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    b.storage.put(
      'source-csv',
      `${OTHER_USER}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/${id(6)}.csv`,
      'x',
      T0,
    );

    a.storage.clearCalls();
    const report = value(await a.checker.check({ now: T0 + 3 * HOUR }));
    expect(report).toMatchObject({ findings: [], rowsChecked: 0, objectsChecked: 0 });
    // every Storage request A made named A's own folder
    expect(a.storage.calls.length).toBeGreaterThan(0);
    for (const c of a.storage.calls) {
      expect(c.path === TEST_USER || c.path.startsWith(`${TEST_USER}/`)).toBe(true);
    }

    // B's own check does see them, and A cannot clean them up even when handed the findings
    const theirs = value(await b.checker.check({ now: T0 + 3 * HOUR }));
    expect(kinds(theirs.findings)).toEqual(['object_without_row', 'reserved_without_object']);
    const results = await a.checker.cleanUp(theirs.findings, {
      now: T0 + 3 * HOUR,
      confirmed: true,
    });
    expect(results.every((r) => r.status !== 'done')).toBe(true);
    expect(b.backend.rows('source_files')).toHaveLength(1);
    expect(b.storage.objects()).toHaveLength(1);
  });

  it('refuses to build a request for a foreign path even through the gateway', async () => {
    const t = setup();
    const gateway = createStoredFilesGateway(
      createFilesCtx({
        client: t.backend.client(TEST_USER),
        storage: t.storage.storage(TEST_USER),
        userId: TEST_USER,
      }),
    );
    t.storage.put('source-csv', `${OTHER_USER}/x/${id(1)}.csv`, 'x', T0);
    t.storage.clearCalls();
    for (const path of [`${OTHER_USER}/x/${id(1)}.csv`, `${TEST_USER}/../${OTHER_USER}/x`]) {
      expect((await gateway.removeObject('source_csv', path)).ok).toBe(false);
      expect((await gateway.objectExists('source_csv', path)).ok).toBe(false);
    }
    expect(t.storage.calls).toEqual([]);
    expect(t.storage.objects()).toHaveLength(1);
  });
});

describe('cleanUp', () => {
  async function dirty() {
    const t = setup();
    await ready(t);
    await row(t, 1, 'reserved'); // reserved without object
    const p2 = await row(t, 2, 'reserved', SHA_B); // reserved with object
    t.storage.put('source-csv', p2, 'x', T0);
    await row(t, 3, 'uploaded', 'c'.repeat(64)); // uploaded, object missing
    const orphan = `${TEST_USER}/${W1}/${id(9)}.csv`;
    t.storage.put('source-csv', orphan, 'x', T0); // object without row
    const now = T0 + 2 * HOUR;
    const report = value(await t.checker.check({ now }));
    return { t, report, now, orphan };
  }

  it('changes nothing without confirmation', async () => {
    const { t, report, now } = await dirty();
    expect(report.findings).toHaveLength(4);
    const before = [t.backend.rows('source_files').length, t.storage.objects().length];
    const results = await t.checker.cleanUp(report.findings, { now, confirmed: false });
    expect(results.every((r) => r.status === 'skipped' && r.reason === 'not_confirmed')).toBe(true);
    expect([t.backend.rows('source_files').length, t.storage.objects().length]).toEqual(before);
  });

  it('applies each confirmed finding, reports progress, and a second run does nothing', async () => {
    const { t, report, now, orphan } = await dirty();
    const progress: number[] = [];
    const results = await t.checker.cleanUp(report.findings, {
      now,
      confirmed: true,
      onProgress: (done, total) => progress.push(done * 10 + total),
    });
    expect(results.map((r) => r.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(progress).toEqual([14, 24, 34, 44]);
    const rows = t.backend.rows('source_files');
    expect(rows.map((r) => [r.id, r.upload_state])).toEqual([[id(2), 'uploaded']]);
    expect(t.storage.objects().some((o) => o.path === orphan)).toBe(false);

    const again = await t.checker.cleanUp(report.findings, { now, confirmed: true });
    expect(again.map((r) => r.status)).toEqual(['skipped', 'skipped', 'skipped', 'skipped']);
    expect(value(await t.checker.check({ now })).findings).toEqual([]);
  });

  it('cleans only the selected findings', async () => {
    const { t, report, now } = await dirty();
    const only = report.findings.filter((f) => f.kind === 'object_without_row');
    await t.checker.cleanUp(only, { now, confirmed: true });
    expect(t.backend.rows('source_files')).toHaveLength(3);
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('skips an orphan object whose row appeared after the check (an upload on its way)', async () => {
    const t = setup();
    await ready(t);
    const path = `${TEST_USER}/${W1}/${id(4)}.csv`;
    t.storage.put('source-csv', path, 'x', T0);
    const now = T0 + 2 * HOUR;
    const report = value(await t.checker.check({ now }));
    await row(t, 4, 'reserved');
    const [r] = await t.checker.cleanUp(report.findings, { now, confirmed: true });
    expect(r).toMatchObject({ status: 'skipped', reason: 'changed_since_check' });
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('skips a reserved row whose object appeared after the check', async () => {
    const t = setup();
    await ready(t);
    const path = await row(t, 1, 'reserved');
    const now = T0 + 2 * HOUR;
    const report = value(await t.checker.check({ now }));
    t.storage.put('source-csv', path, 'x', T0);
    const [r] = await t.checker.cleanUp(report.findings, { now, confirmed: true });
    expect(r).toMatchObject({ status: 'skipped', reason: 'changed_since_check' });
    expect(t.backend.rows('source_files')).toHaveLength(1);
  });

  it('does not delete anything younger than the grace period, even if handed such a finding', async () => {
    const t = setup();
    await ready(t);
    await row(t, 1, 'reserved');
    const forged: Finding = {
      id: 'x',
      kind: 'reserved_without_object',
      action: 'delete_row',
      store: 'source_csv',
      path: `${TEST_USER}/${W1}/${id(1)}.csv`,
      rowId: id(1),
      createdAt: T0 - 10 * HOUR, // claims to be old; the row itself is young
    };
    const [r] = await t.checker.cleanUp([forged], { now: T0 + 10, confirmed: true });
    expect(r).toMatchObject({ status: 'skipped', reason: 'within_grace' });
    expect(t.backend.rows('source_files')).toHaveLength(1);

    t.storage.put('source-csv', `${TEST_USER}/${W1}/${id(2)}.csv`, 'x', T0);
    const young: Finding = {
      ...forged,
      kind: 'object_without_row',
      action: 'delete_object',
      path: `${TEST_USER}/${W1}/${id(2)}.csv`,
      createdAt: T0,
    };
    const [o] = await t.checker.cleanUp([young], { now: T0 + 10, confirmed: true });
    expect(o).toMatchObject({ status: 'skipped', reason: 'within_grace' });
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('refuses a finding that names a foreign path and removes nothing', async () => {
    const t = setup();
    const foreignPath = `${OTHER_USER}/x/${id(1)}.csv`;
    t.storage.put('source-csv', foreignPath, 'x', T0 - 10 * HOUR);
    const forged: Finding = {
      id: 'f',
      kind: 'object_without_row',
      action: 'delete_object',
      store: 'source_csv',
      path: foreignPath,
      createdAt: T0 - 10 * HOUR,
    };
    t.storage.clearCalls();
    const [r] = await t.checker.cleanUp([forged], { now: T0, confirmed: true });
    expect(r?.status).toBe('failed');
    expect(t.storage.calls).toEqual([]);
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('reports an object that cannot be removed as failed, and keeps going', async () => {
    const { t, report, now } = await dirty();
    t.storage.failNext({
      operation: 'remove',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const results = await t.checker.cleanUp(report.findings, { now, confirmed: true });
    const byKind = Object.fromEntries(results.map((r) => [r.finding.kind, r.status]));
    expect(byKind).toEqual({
      reserved_without_object: 'done',
      reserved_with_object: 'done',
      uploaded_missing_object: 'done',
      object_without_row: 'failed',
    });
  });
});
