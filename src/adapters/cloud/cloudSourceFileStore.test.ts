import { describe, expect, it } from 'vitest';
import { bigWorld, W1, W2, error, value } from '../../testing/cloudWorldFixtures';
import { OTHER_USER, TEST_USER, createFakeCloudWithFiles } from '../../testing/fakeCloud';
import type { StoredFile } from '../../services/storage/types';
import { deleteWorldWithFiles } from '../../services/storage/worldDeletion';
import type { CloudErrorClassification } from './classifyCloudError';
import { sha256Hex } from './sha256';

// Optional CSV retention against the in-repo fakes (P16.11). The fakes restate the migrations;
// the live behaviour is covered by docs/pending-live-checks.md, not by these tests.
const T0 = Date.UTC(2026, 0, 1);
const csv = (text: string) => new Blob([text], { type: 'text/csv' });
const ENTITIES = csv('id,name\na,Alpha\nb,Beta\n');
const RELS = csv('src,dst\na,b\n');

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

async function withWorld(id = W1) {
  const t = setup();
  value(await t.repos.worlds.createWorld(bigWorld(3, 0, id)));
  return t;
}

const input = (
  blob: Blob,
  name = 'entities.csv',
  role: 'entities' | 'relationships' = 'entities',
) => ({
  role,
  name,
  file: blob,
});

describe('retain', () => {
  it('reserves a row, uploads the object, marks it uploaded, and downloads the same bytes', async () => {
    const { files, backend, storage } = await withWorld();
    const [a, b] = await files.sourceFiles.retain(W1, [
      input(ENTITIES),
      input(RELS, 'relationships.csv', 'relationships'),
    ]);
    expect(a?.status).toBe('stored');
    expect(b?.status).toBe('stored');

    const rows = backend.rows('source_files');
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.upload_state === 'uploaded')).toBe(true);
    expect(rows[0]?.sha256).toBe(await sha256Hex(ENTITIES));
    expect(rows[0]?.storage_path).toBe(`${TEST_USER}/${W1}/${String(rows[0]?.id)}.csv`);
    expect(storage.objects().map((o) => o.path)).toEqual(rows.map((r) => r.storage_path));

    const stored = a?.status === 'stored' ? a.file : null;
    const listed = value(await files.sourceFiles.list(W1));
    expect(listed.map((f) => f.name)).toEqual(['entities.csv', 'relationships.csv']);
    const download = value(await files.sourceFiles.download(stored?.id ?? ''));
    expect(download.name).toBe('entities.csv');
    expect(await download.file.text()).toBe('id,name\na,Alpha\nb,Beta\n');
  });

  it('stores a file the browser reported with no type or a spreadsheet type', async () => {
    const { files, storage } = await withWorld();
    const out = await files.sourceFiles.retain(W1, [
      input(new File(['a,b\n1,2\n'], 'one.csv', { type: '' })),
      input(new File(['c,d\n3,4\n'], 'two.csv', { type: 'application/vnd.ms-excel' }), 'two.csv'),
    ]);
    expect(out.map((r) => r.status)).toEqual(['stored', 'stored']);
    expect(storage.objects().map((o) => o.mimeType)).toEqual(['text/csv', 'text/csv']);
  });

  it('keeps one copy of the same content per world, and sends nothing the second time', async () => {
    const { files, backend, storage } = await withWorld();
    expect((await files.sourceFiles.retain(W1, [input(ENTITIES)]))[0]?.status).toBe('stored');
    storage.clearCalls();
    backend.clearCalls();
    // same bytes, different name and role: still the same file
    const again = await files.sourceFiles.retain(W1, [
      input(csv('id,name\na,Alpha\nb,Beta\n'), 'copy.csv'),
    ]);
    expect(again[0]?.status).toBe('duplicate');
    expect(storage.calls).toEqual([]);
    expect(backend.rows('source_files')).toHaveLength(1);
    expect(storage.objects()).toHaveLength(1);
  });

  it('keeps the same content separately in another world', async () => {
    const { files, repos, backend } = await withWorld();
    value(await repos.worlds.createWorld(bigWorld(3, 0, W2)));
    await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    expect((await files.sourceFiles.retain(W2, [input(ENTITIES)]))[0]?.status).toBe('stored');
    expect(backend.rows('source_files')).toHaveLength(2);
  });

  it('removes the reserved row when the upload fails, and a retry then works (nothing lost)', async () => {
    const { files, backend, storage, seen } = await withWorld();
    storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const [failed] = await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    expect(failed).toMatchObject({ status: 'failed', cleaned: true, failure: { capacity: true } });
    expect(backend.rows('source_files')).toHaveLength(0);
    expect(storage.objects()).toHaveLength(0);
    expect(seen.some((c) => c.class === 'capacity')).toBe(true);
    // the caller still holds the file; trying again stores it
    expect((await files.sourceFiles.retain(W1, [input(ENTITIES)]))[0]?.status).toBe('stored');
  });

  it('leaves the reserved row when the compensating delete also fails, and reports it', async () => {
    const { files, backend, storage } = await withWorld();
    storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 503, statusCode: '503' },
    });
    backend.failNext({
      table: 'source_files',
      operation: 'delete',
      status: 0,
      error: { code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' },
    });
    const [failed] = await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    expect(failed).toMatchObject({ status: 'failed', cleaned: false });
    expect(backend.rows('source_files').map((r) => r.upload_state)).toEqual(['reserved']);
    // while it stays reserved the same content is reported as in progress, not stored twice
    expect((await files.sourceFiles.retain(W1, [input(ENTITIES)]))[0]?.status).toBe('in_progress');
    expect(storage.objects()).toHaveLength(0);
  });

  it('reports an uploaded object whose row could not be marked, and leaves the row reserved', async () => {
    const { files, backend, storage } = await withWorld();
    backend.failNext({
      table: 'source_files',
      operation: 'update',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const [r] = await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    expect(r?.status).toBe('unmarked');
    expect(storage.objects()).toHaveLength(1);
    expect(backend.rows('source_files').map((x) => x.upload_state)).toEqual(['reserved']);
  });

  it('treats a lost answer to the marking update as stored when the row did change', async () => {
    const { files, backend } = await withWorld();
    backend.failNext({
      table: 'source_files',
      operation: 'update',
      commit: true,
      status: 0,
      error: { code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' },
    });
    expect((await files.sourceFiles.retain(W1, [input(ENTITIES)]))[0]?.status).toBe('stored');
    expect(backend.rows('source_files').map((x) => x.upload_state)).toEqual(['uploaded']);
  });

  it('removes the row after an upload whose answer was lost, leaving the object for "Check stored files"', async () => {
    const { files, backend, storage } = await withWorld();
    storage.failNext({ operation: 'upload', commit: true, error: { message: 'lost', status: 0 } });
    const [r] = await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    expect(r?.status).toBe('failed');
    expect(backend.rows('source_files')).toHaveLength(0);
    expect(storage.objects()).toHaveLength(1);
  });

  it('refuses files that break a technical safeguard before any request is made', async () => {
    const { files, backend, storage } = await withWorld();
    backend.clearCalls();
    const big = new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]);
    const results = await files.sourceFiles.retain(W1, [
      input(csv('')),
      input(big, 'big.csv'),
      input(ENTITIES, ''),
      { role: 'sideways' as 'entities', name: 'x.csv', file: ENTITIES },
      input(ENTITIES, 'a\u0000b.csv'),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'failed',
      'failed',
      'failed',
      'failed',
      'failed',
    ]);
    expect(results[1]).toMatchObject({ failure: { tooLarge: true } });
    expect(backend.calls.filter((c) => c.table === 'source_files')).toEqual([]);
    expect(storage.calls).toEqual([]);
    expect((await files.sourceFiles.retain('not-a-uuid', [input(ENTITIES)]))[0]?.status).toBe(
      'failed',
    );
  });

  it('continues with the next file after one fails', async () => {
    const { files, storage } = await withWorld();
    storage.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const out = await files.sourceFiles.retain(W1, [
      input(ENTITIES),
      input(RELS, 'r.csv', 'relationships'),
    ]);
    expect(out.map((r) => r.status)).toEqual(['failed', 'stored']);
  });

  it('does not keep a file for a world that does not exist', async () => {
    const { files, storage } = setup();
    const [r] = await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    expect(r?.status).toBe('failed');
    expect(storage.objects()).toHaveLength(0);
  });
});

describe('download and remove', () => {
  async function stored(): Promise<{ t: Awaited<ReturnType<typeof withWorld>>; file: StoredFile }> {
    const t = await withWorld();
    const [r] = await t.files.sourceFiles.retain(W1, [input(ENTITIES)]);
    if (r?.status !== 'stored') throw new Error('not stored');
    return { t, file: r.file };
  }

  it('refuses bytes that do not match the recorded hash', async () => {
    const { t, file } = await stored();
    t.storage.put('source-csv', file.storagePath, 'id,name\nzzz\n');
    expect(error(await t.files.sourceFiles.download(file.id))).toMatchObject({
      kind: 'integrity',
      resource: 'stored_file',
    });
  });

  it('does not download a reserved row, a missing id or another user’s file', async () => {
    const { t, file } = await stored();
    const other = setup({ userId: OTHER_USER, shared: t });
    expect(error(await other.files.sourceFiles.download(file.id)).kind).toBe('not_found');
    expect(error(await t.files.sourceFiles.download('not-a-uuid')).kind).toBe('not_found');
    t.backend.tamper(
      'source_files',
      () => true,
      () => ({ upload_state: 'reserved' }),
    );
    expect(error(await t.files.sourceFiles.download(file.id)).kind).toBe('not_found');
  });

  it('rejects a row whose path points outside the own folder (never reaches Storage)', async () => {
    const { t, file } = await stored();
    t.backend.tamper(
      'source_files',
      () => true,
      () => ({
        storage_path: `${OTHER_USER}/${W1}/${file.id}.csv`,
      }),
    );
    t.storage.clearCalls();
    expect(error(await t.files.sourceFiles.download(file.id)).kind).toBe('integrity');
    expect(t.storage.calls).toEqual([]);
  });

  it('removes the object and then the row', async () => {
    const { t, file } = await stored();
    value(await t.files.sourceFiles.remove(file.id));
    expect(t.storage.objects()).toHaveLength(0);
    expect(t.backend.rows('source_files')).toHaveLength(0);
    expect((await t.files.sourceFiles.remove(file.id)).ok).toBe(false);
  });

  it('keeps the row when the object cannot be removed, and flags capacity', async () => {
    const { t, file } = await stored();
    t.storage.failNext({
      operation: 'remove',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const r = await t.files.sourceFiles.remove(file.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.capacity).toBe(true);
    expect(t.backend.rows('source_files')).toHaveLength(1);
    expect(t.storage.objects()).toHaveLength(1);
  });

  it('does not take a silent no-op removal for a success', async () => {
    const { t, file } = await stored();
    // A policy that hides an object makes the real API answer success with an empty list.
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
    const r = await files.sourceFiles.remove(file.id);
    expect(r.ok).toBe(false);
    expect(t.backend.rows('source_files')).toHaveLength(1);
    expect(t.storage.objects()).toHaveLength(1);
  });
});

describe('world deletion removes objects first', () => {
  it('removes every object of the world, then the world, then the rows go with it', async () => {
    const { files, repos, backend, storage } = await withWorld();
    value(await repos.worlds.createWorld(bigWorld(3, 0, W2)));
    await files.sourceFiles.retain(W1, [input(ENTITIES), input(RELS, 'r.csv', 'relationships')]);
    await files.sourceFiles.retain(W2, [input(ENTITIES)]);
    const report = value(
      await deleteWorldWithFiles({ worlds: repos.worlds, files: files.sourceFiles }, W1),
    );
    expect(report).toMatchObject({ filesRemoved: 2, orphans: [], listingFailed: false });
    expect(storage.objects().map((o) => o.path.split('/')[1])).toEqual([W2]);
    expect(backend.rows('source_files')).toHaveLength(1);
    expect(backend.rows('worlds').map((w) => w.id)).toEqual([W2]);
  });

  it('removes an object that has no row too (it lives in the world folder)', async () => {
    const { files, repos, storage } = await withWorld();
    storage.put(
      'source-csv',
      `${TEST_USER}/${W1}/${'f'.repeat(8)}-0000-4000-8000-000000000000.csv`,
      'x',
    );
    const report = value(
      await deleteWorldWithFiles({ worlds: repos.worlds, files: files.sourceFiles }, W1),
    );
    expect(report.filesRemoved).toBe(1);
    expect(storage.objects()).toHaveLength(0);
  });

  it('still deletes the world when removal is forced to fail, and reports the orphan', async () => {
    const { files, repos, backend, storage } = await withWorld();
    const [r] = await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    const path = r?.status === 'stored' ? r.file.storagePath : '';
    storage.failNext({
      operation: 'remove',
      times: 5,
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    const report = value(
      await deleteWorldWithFiles({ worlds: repos.worlds, files: files.sourceFiles }, W1),
    );
    expect(report.orphans).toEqual([path]);
    expect(report.filesRemoved).toBe(0);
    expect(report.capacity).toBe(true);
    // the world and its rows are gone, the object is not
    expect(backend.rows('worlds')).toHaveLength(0);
    expect(backend.rows('source_files')).toHaveLength(0);
    expect(storage.objects().map((o) => o.path)).toEqual([path]);
  });

  it('does nothing when the rows cannot be read', async () => {
    const { files, repos, backend, storage } = await withWorld();
    await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    backend.failNext({
      table: 'source_files',
      operation: 'select',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const r = await deleteWorldWithFiles({ worlds: repos.worlds, files: files.sourceFiles }, W1);
    expect(r.ok).toBe(false);
    expect(backend.rows('worlds')).toHaveLength(1);
    expect(storage.objects()).toHaveLength(1);
  });

  it('reports files already removed when the world deletion itself fails', async () => {
    const { files, repos, backend } = await withWorld();
    await files.sourceFiles.retain(W1, [input(ENTITIES)]);
    backend.failNext({
      table: 'worlds',
      operation: 'delete',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    const r = await deleteWorldWithFiles({ worlds: repos.worlds, files: files.sourceFiles }, W1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.filesRemoved).toBe(1);
    expect(backend.rows('worlds')).toHaveLength(1);
  });

  it('works without a file store', async () => {
    const { repos } = await withWorld();
    const r = value(await deleteWorldWithFiles({ worlds: repos.worlds }, W1));
    expect(r.filesRemoved).toBe(0);
  });
});

describe('two users on one project', () => {
  it('never lets user B read, list, remove or reserve against user A’s files', async () => {
    const a = await withWorld();
    const [r] = await a.files.sourceFiles.retain(W1, [input(ENTITIES)]);
    const file = r?.status === 'stored' ? r.file : null;
    const b = setup({ userId: OTHER_USER, shared: a });
    expect(value(await b.files.sourceFiles.list(W1))).toEqual([]);
    expect(error(await b.files.sourceFiles.download(file?.id ?? '')).kind).toBe('not_found');
    expect((await b.files.sourceFiles.remove(file?.id ?? '')).ok).toBe(false);
    expect((await b.files.sourceFiles.retain(W1, [input(ENTITIES)]))[0]?.status).toBe('failed');
    expect(a.storage.objects()).toHaveLength(1);
    expect(a.backend.rows('source_files')).toHaveLength(1);
  });
});
