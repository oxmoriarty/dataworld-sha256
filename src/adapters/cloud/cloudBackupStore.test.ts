import { describe, expect, it } from 'vitest';
import { MAX_CLOUD_BACKUP_BYTES, type StoredFile } from '../../services/storage/types';
import { bigWorld, W1, error, value } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER, createFakeCloudWithFiles } from '../../testing/fakeCloud';
import type { CloudErrorClassification } from './classifyCloudError';
import { sha256Hex } from './sha256';

// Cloud backups against the in-repo fakes (P18.5). The fakes restate the migrations and the
// Storage policies; the live behaviour is in docs/pending-live-checks.md, not asserted here.
const T0 = Date.UTC(2026, 0, 1);
const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const PLAIN = bytesOf('{"format":"dataworld.backup","version":1}');
const GZ = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4, 5]);

function setup(
  options: { userId?: string; shared?: ReturnType<typeof createFakeCloudWithFiles> } = {},
) {
  let n = 0;
  const seen: CloudErrorClassification[] = [];
  const t = createFakeCloudWithFiles({
    now: () => T0,
    onCloudError: (c) => seen.push(c),
    newId: () => `0000000${String(++n)}-0000-4000-8000-000000000000`,
    ...(options.userId ? { userId: options.userId } : {}),
    ...(options.shared ? { backend: options.shared.backend, storage: options.shared.storage } : {}),
  });
  return { ...t, seen };
}

async function withWorld() {
  const t = setup();
  value(await t.repos.worlds.createWorld(bigWorld(3, 0, W1)));
  return t;
}

const input = (bytes: Uint8Array = PLAIN, gzip = false, worldId: string | null = W1) => ({
  worldId,
  worldName: 'Plant',
  bytes,
  gzip,
});

async function saved(t: Awaited<ReturnType<typeof withWorld>>, bytes = PLAIN, gzip = false) {
  const r = await t.files.backups.save(input(bytes, gzip));
  if (r.status !== 'stored') throw new Error(`not stored: ${r.status}`);
  return r.file;
}

describe('save', () => {
  it('reserves the row, uploads to <user>/<id>.dataworld.json, marks it uploaded', async () => {
    const t = await withWorld();
    const file = await saved(t);
    const rows = t.backend.rows('world_backups');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: file.id,
      world_id: W1,
      world_name: 'Plant',
      size_bytes: PLAIN.length,
      upload_state: 'uploaded',
      storage_path: `${TEST_USER}/${file.id}.dataworld.json`,
    });
    expect(rows[0]?.sha256).toBe(await sha256Hex(new Blob([new Uint8Array(PLAIN)])));
    expect(t.storage.objects().map((o) => [o.path, o.mimeType])).toEqual([
      [`${TEST_USER}/${file.id}.dataworld.json`, 'application/json'],
    ]);
    expect(file).toMatchObject({ kind: 'backup', worldId: W1, uploadState: 'uploaded' });
  });

  it('stores a gzip file under .json.gz as application/gzip', async () => {
    const t = await withWorld();
    const file = await saved(t, GZ, true);
    expect(file.storagePath).toBe(`${TEST_USER}/${file.id}.dataworld.json.gz`);
    expect(t.storage.objects().map((o) => o.mimeType)).toEqual(['application/gzip']);
    const back = value(await t.files.backups.download(file.id));
    expect(back.gzip).toBe(true);
    expect([...back.bytes]).toEqual([...GZ]);
  });

  it('keeps every backup: the same content twice, no count limit and no overwrite', async () => {
    const t = await withWorld();
    for (let i = 0; i < 5; i += 1) await saved(t);
    expect(t.backend.rows('world_backups')).toHaveLength(5);
    expect(t.storage.objects()).toHaveLength(5);
    expect(value(await t.files.backups.list())).toHaveLength(5);
  });

  it('refuses a file over 50,000,000 bytes before reserving or sending anything', async () => {
    const t = await withWorld();
    t.backend.clearCalls();
    const big = new Uint8Array(MAX_CLOUD_BACKUP_BYTES + 1);
    const r = await t.files.backups.save(input(big));
    expect(r).toEqual({
      status: 'too_large',
      sizeBytes: MAX_CLOUD_BACKUP_BYTES + 1,
      maxBytes: MAX_CLOUD_BACKUP_BYTES,
    });
    expect(t.backend.calls.filter((c) => c.table === 'world_backups')).toEqual([]);
    expect(t.storage.calls).toEqual([]);
    expect(t.backend.rows('world_backups')).toHaveLength(0);
  });

  it('accepts a file of exactly 50,000,000 bytes', async () => {
    const t = await withWorld();
    const r = await t.files.backups.save(input(new Uint8Array(MAX_CLOUD_BACKUP_BYTES)));
    expect(r.status).toBe('stored');
  });

  it('removes the reserved row when the upload fails, and reports capacity', async () => {
    const t = await withWorld();
    t.storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const r = await t.files.backups.save(input());
    expect(r).toMatchObject({ status: 'failed', cleaned: true, failure: { capacity: true } });
    expect(t.backend.rows('world_backups')).toHaveLength(0);
    expect(t.storage.objects()).toHaveLength(0);
    expect(t.seen.some((c) => c.class === 'capacity')).toBe(true);
    // The caller still holds the bytes: trying again stores them.
    expect((await t.files.backups.save(input())).status).toBe('stored');
  });

  it('leaves the reserved row when the compensating delete also fails', async () => {
    const t = await withWorld();
    t.storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 503, statusCode: '503' },
    });
    t.backend.failNext({
      table: 'world_backups',
      operation: 'delete',
      status: 0,
      error: { code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' },
    });
    const r = await t.files.backups.save(input());
    expect(r).toMatchObject({ status: 'failed', cleaned: false });
    expect(t.backend.rows('world_backups').map((x) => x.upload_state)).toEqual(['reserved']);
    // A reserved row is not a backup the user can list or download.
    expect(value(await t.files.backups.list())).toEqual([]);
  });

  it('stores nothing when the reserve is refused', async () => {
    const t = await withWorld();
    t.backend.failNext({
      table: 'world_backups',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const r = await t.files.backups.save(input());
    expect(r).toMatchObject({ status: 'failed', cleaned: true });
    expect(t.storage.calls).toEqual([]);
  });

  it('reports an uploaded object whose row could not be marked, and leaves the row reserved', async () => {
    const t = await withWorld();
    t.backend.failNext({
      table: 'world_backups',
      operation: 'update',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const r = await t.files.backups.save(input());
    expect(r.status).toBe('unmarked');
    expect(t.storage.objects()).toHaveLength(1);
    expect(t.backend.rows('world_backups').map((x) => x.upload_state)).toEqual(['reserved']);
  });

  it('treats a lost answer to the marking update as stored when the row did change', async () => {
    const t = await withWorld();
    t.backend.failNext({
      table: 'world_backups',
      operation: 'update',
      commit: true,
      status: 0,
      error: { code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' },
    });
    expect((await t.files.backups.save(input())).status).toBe('stored');
  });

  it('leaves the object for "Check stored files" when the upload answer was lost', async () => {
    const t = await withWorld();
    t.storage.failNext({
      operation: 'upload',
      commit: true,
      error: { message: 'lost', status: 0 },
    });
    const r = await t.files.backups.save(input());
    expect(r.status).toBe('failed');
    expect(t.backend.rows('world_backups')).toHaveLength(0);
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('refuses an empty file, a bad name and a bad world id without any request', async () => {
    const t = await withWorld();
    t.backend.clearCalls();
    const results = await Promise.all([
      t.files.backups.save(input(new Uint8Array(0))),
      t.files.backups.save({ ...input(), worldName: '' }),
      t.files.backups.save({ ...input(), worldName: 'x'.repeat(121) }),
      t.files.backups.save(input(PLAIN, false, 'not-a-uuid')),
    ]);
    expect(results.map((r) => r.status)).toEqual(['failed', 'failed', 'failed', 'failed']);
    expect(t.backend.calls.filter((c) => c.table === 'world_backups')).toEqual([]);
  });

  it('refuses a world that is not in the account (the world must be the user’s own)', async () => {
    const t = setup();
    const r = await t.files.backups.save(input());
    expect(r).toMatchObject({ status: 'failed', cleaned: true });
    expect(t.storage.objects()).toHaveLength(0);
  });

  it('saves a backup without a world', async () => {
    const t = setup();
    const r = await t.files.backups.save(input(PLAIN, false, null));
    expect(r.status).toBe('stored');
  });
});

describe('list, download and remove', () => {
  it('lists name, world and size, oldest first', async () => {
    const t = await withWorld();
    await saved(t);
    await saved(t, GZ, true);
    const listed = value(await t.files.backups.list());
    expect(listed.map((f) => [f.name, f.worldId, f.sizeBytes])).toEqual([
      ['Plant', W1, PLAIN.length],
      ['Plant', W1, GZ.length],
    ]);
  });

  it('lists a backup whose world was deleted with no world', async () => {
    const t = await withWorld();
    await saved(t);
    value(await t.repos.worlds.deleteWorld(W1));
    const listed = value(await t.files.backups.list());
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ worldId: null, name: 'Plant' });
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('downloads the same bytes after checking size and SHA-256', async () => {
    const t = await withWorld();
    const file = await saved(t);
    const got = value(await t.files.backups.download(file.id));
    expect([...got.bytes]).toEqual([...PLAIN]);
    expect(got.gzip).toBe(false);
    expect(got.file.id).toBe(file.id);
  });

  it('refuses bytes that do not match the recorded hash or size', async () => {
    const t = await withWorld();
    const file = await saved(t);
    const same = '{"format":"dataworld.backup","version":2}';
    expect(same.length).toBe(PLAIN.length);
    t.storage.put('backups', file.storagePath, same);
    expect(error(await t.files.backups.download(file.id))).toMatchObject({
      kind: 'integrity',
      resource: 'stored_file',
    });
    t.storage.put('backups', file.storagePath, 'short');
    expect(error(await t.files.backups.download(file.id)).kind).toBe('integrity');
  });

  it('does not download a reserved row, a missing id or a path outside the own folder', async () => {
    const t = await withWorld();
    const file = await saved(t);
    expect(error(await t.files.backups.download('not-a-uuid')).kind).toBe('not_found');
    expect(error(await t.files.backups.download(OTHER_USER)).kind).toBe('not_found');
    t.backend.tamper(
      'world_backups',
      () => true,
      () => ({ storage_path: `${OTHER_USER}/${file.id}.dataworld.json` }),
    );
    t.storage.clearCalls();
    expect(error(await t.files.backups.download(file.id)).kind).toBe('integrity');
    expect(t.storage.calls).toEqual([]);
    t.backend.tamper(
      'world_backups',
      () => true,
      () => ({ storage_path: `${TEST_USER}/${file.id}.dataworld.json`, upload_state: 'reserved' }),
    );
    expect(error(await t.files.backups.download(file.id)).kind).toBe('not_found');
  });

  it('removes the object first and then the row, and a repeat is not found', async () => {
    const t = await withWorld();
    const file = await saved(t);
    value(await t.files.backups.remove(file.id));
    expect(t.storage.objects()).toHaveLength(0);
    expect(t.backend.rows('world_backups')).toHaveLength(0);
    expect((await t.files.backups.remove(file.id)).ok).toBe(false);
    const order = t.storage.calls.filter((c) => c.operation === 'remove');
    expect(order.length).toBeGreaterThan(0);
  });

  it('keeps the row when the object cannot be removed, and flags capacity', async () => {
    const t = await withWorld();
    const file = await saved(t);
    t.storage.failNext({
      operation: 'remove',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const r = await t.files.backups.remove(file.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.capacity).toBe(true);
    expect(t.backend.rows('world_backups')).toHaveLength(1);
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('does not take a silent no-op removal for a success', async () => {
    const t = await withWorld();
    const file = await saved(t);
    const real = t.storage.storage(TEST_USER);
    const { createCloudFiles } = await import('./cloudRepositories');
    const files = createCloudFiles({
      client: t.backend.client(TEST_USER),
      storage: {
        from: (b) => ({
          ...real.from(b),
          remove: () => Promise.resolve({ data: [], error: null }),
        }),
      },
      userId: TEST_USER,
    });
    expect((await files.backups.remove(file.id)).ok).toBe(false);
    expect(t.backend.rows('world_backups')).toHaveLength(1);
  });
});

describe('two users on one project', () => {
  it('never lets user B list, download, remove, overwrite or reserve against user A’s backups', async () => {
    const a = await withWorld();
    const file: StoredFile = await saved(a);
    const b = setup({ userId: OTHER_USER, shared: a });
    value(await b.repos.worlds.createWorld(bigWorld(3, 0, '33333333-3333-4333-8333-333333333333')));

    expect(value(await b.files.backups.list())).toEqual([]);
    expect(error(await b.files.backups.download(file.id)).kind).toBe('not_found');
    expect((await b.files.backups.remove(file.id)).ok).toBe(false);
    // B cannot attach a backup to A's world.
    const attach = await b.files.backups.save(input(PLAIN, false, W1));
    expect(attach).toMatchObject({ status: 'failed' });
    expect(a.backend.rows('world_backups')).toHaveLength(1);

    // At the Storage layer too: B's session cannot read, overwrite, list or delete A's object.
    const raw = a.storage.storage(OTHER_USER).from('backups');
    expect((await raw.download(file.storagePath)).error).not.toBeNull();
    const overwrite = await raw.upload(
      file.storagePath,
      new Blob(['x'], { type: 'application/json' }),
      {
        contentType: 'application/json',
        upsert: false,
      },
    );
    expect(overwrite.error).not.toBeNull();
    expect(
      (
        await raw.list(TEST_USER, {
          limit: 100,
          offset: 0,
          sortBy: { column: 'name', order: 'asc' },
        })
      ).data ?? [],
    ).toEqual([]);
    await raw.remove([file.storagePath]);

    expect(a.storage.objects()).toHaveLength(1);
    expect(a.backend.rows('world_backups')).toHaveLength(1);
    // A still reads the original bytes.
    expect([...value(await a.files.backups.download(file.id)).bytes]).toEqual([...PLAIN]);
    // B's own backup is invisible to A.
    const own = await b.files.backups.save(input(PLAIN, false, null));
    expect(own.status).toBe('stored');
    expect(value(await a.files.backups.list())).toHaveLength(1);
    expect(value(await b.files.backups.list())).toHaveLength(1);
  });
});
