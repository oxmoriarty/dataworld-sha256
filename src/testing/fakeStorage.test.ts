import { describe, expect, it } from 'vitest';
import { createFakeStorage } from './fakeStorage';
import { createFakeSupabase } from './fakeSupabase';
import { OTHER_USER, TEST_USER } from './fakeCloud';

// The fake restates migrations 0003, 0004, 0005 and 0006. These tests pin what the fake does, so a
// change to it is deliberate. They are not evidence about the live project.
const W = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const F1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const F2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
const csv = (text = 'a,b\n1,2\n') => new Blob([text], { type: 'text/csv' });

async function world(backend: ReturnType<typeof createFakeSupabase>, user: string, id = W) {
  const r = await backend.client(user).from('worlds').insert({
    id,
    name: 'W',
    source_label: 'CSV',
    is_synthetic: false,
  });
  expect(r.error).toBeNull();
}

function fileRow(user: string, id = F1, worldId = W, sha = SHA) {
  return {
    id,
    world_id: worldId,
    role: 'entities',
    original_name: 'e.csv',
    size_bytes: 8,
    sha256: sha,
    storage_path: `${user}/${worldId}/${id}.csv`,
  };
}

function setup() {
  const backend = createFakeSupabase({ now: () => Date.UTC(2026, 0, 1) });
  const fake = createFakeStorage(backend, { now: () => Date.UTC(2026, 0, 1) });
  return { backend, fake };
}

describe('source_files and the file_state_guard trigger', () => {
  it('stores a reserved row, moves it to uploaded once, and refuses everything else', async () => {
    const { backend } = setup();
    await world(backend, TEST_USER);
    const db = backend.client(TEST_USER);
    expect((await db.from('source_files').insert(fileRow(TEST_USER))).error).toBeNull();
    // an insert cannot start in the uploaded state
    const born = await db
      .from('source_files')
      .insert({ ...fileRow(TEST_USER, F2, W, SHA2), upload_state: 'uploaded' });
    expect(born.error?.code).toBe('42501');
    // the same content in the same world is a unique violation
    const dup = await db.from('source_files').insert(fileRow(TEST_USER, F2));
    expect(dup.error?.code).toBe('23505');
    // other columns are not granted for update
    const rename = await db.from('source_files').update({ original_name: 'x' }).eq('id', F1);
    expect(rename.error?.code).toBe('42501');
    const up = await db
      .from('source_files')
      .update({ upload_state: 'uploaded' })
      .eq('id', F1)
      .select('id');
    expect(up.error).toBeNull();
    // uploaded cannot go back, by the trigger
    const back = await db.from('source_files').update({ upload_state: 'reserved' }).eq('id', F1);
    expect(back.error?.code).toBe('23514');
  });

  it('enforces the path format, the size limit and the hash format', async () => {
    const { backend } = setup();
    await world(backend, TEST_USER);
    const db = backend.client(TEST_USER);
    expect(
      (
        await db
          .from('source_files')
          .insert({ ...fileRow(TEST_USER), storage_path: `${OTHER_USER}/${W}/${F1}.csv` })
      ).error?.code,
    ).toBe('23514');
    expect(
      (await db.from('source_files').insert({ ...fileRow(TEST_USER), size_bytes: 10485761 })).error
        ?.code,
    ).toBe('23514');
    expect(
      (await db.from('source_files').insert({ ...fileRow(TEST_USER), sha256: 'XYZ' })).error?.code,
    ).toBe('23514');
  });

  it('cascades with the world and hides rows from other users', async () => {
    const { backend } = setup();
    await world(backend, TEST_USER);
    await backend.client(TEST_USER).from('source_files').insert(fileRow(TEST_USER));
    const other = await backend.client(OTHER_USER).from('source_files').select('*');
    expect(other.data).toEqual([]);
    // another user cannot reserve a path for a world that is not theirs
    const foreign = await backend
      .client(OTHER_USER)
      .from('source_files')
      .insert(fileRow(OTHER_USER, F2, W, SHA2));
    expect(foreign.error?.code).toBe('23503');
    await backend.client(TEST_USER).from('worlds').delete().eq('id', W);
    expect(backend.rows('source_files')).toHaveLength(0);
  });
});

describe('app_notices', () => {
  it('shows active rows to signed-in users, never to anon, and cannot be written by the API', async () => {
    const { backend } = setup();
    backend.seed('app_notices', { message: 'Storage is nearly full.', severity: 'warning' });
    backend.seed('app_notices', { message: 'Old notice', active: false });
    const read = await backend.client(TEST_USER).from('app_notices').select('message,severity');
    expect(read.data).toEqual([{ message: 'Storage is nearly full.', severity: 'warning' }]);
    expect((await backend.client(null).from('app_notices').select('*')).error?.code).toBe('42501');
    const write = await backend.client(TEST_USER).from('app_notices').insert({ message: 'x' });
    expect(write.error?.code).toBe('42501');
    expect(
      (await backend.client(TEST_USER).from('app_notices').update({ active: false })).error?.code,
    ).toBe('42501');
    expect((await backend.client(TEST_USER).from('app_notices').delete()).error?.code).toBe(
      '42501',
    );
  });
});

describe('fake Storage policies (migration 0006)', () => {
  it('uploads only after the row is reserved, and refuses everything else', async () => {
    const { backend, fake } = setup();
    await world(backend, TEST_USER);
    const bucket = fake.storage(TEST_USER).from('source-csv');
    const path = `${TEST_USER}/${W}/${F1}.csv`;
    const opts = { contentType: 'text/csv', upsert: false } as const;
    // no reserved row yet
    expect((await bucket.upload(path, csv(), opts)).error?.statusCode).toBe('403');
    await backend.client(TEST_USER).from('source_files').insert(fileRow(TEST_USER));
    expect((await bucket.upload(path, csv(), opts)).error).toBeNull();
    // no overwrite
    expect((await bucket.upload(path, csv(), opts)).error?.statusCode).toBe('409');
    // once marked uploaded a new object for the same path is refused by the policy
    fake.drop('source-csv', path);
    await backend
      .client(TEST_USER)
      .from('source_files')
      .update({ upload_state: 'uploaded' })
      .eq('id', F1);
    expect((await bucket.upload(path, csv(), opts)).error?.statusCode).toBe('403');
  });

  it('refuses another user, anon, a foreign folder, oversize files and other MIME types', async () => {
    const { backend, fake } = setup();
    await world(backend, TEST_USER);
    await backend.client(TEST_USER).from('source_files').insert(fileRow(TEST_USER));
    const path = `${TEST_USER}/${W}/${F1}.csv`;
    const opts = { contentType: 'text/csv', upsert: false } as const;
    expect(
      (await fake.storage(OTHER_USER).from('source-csv').upload(path, csv(), opts)).error,
    ).not.toBeNull();
    expect(
      (await fake.storage(null).from('source-csv').upload(path, csv(), opts)).error,
    ).not.toBeNull();
    const mine = fake.storage(TEST_USER).from('source-csv');
    expect(
      (await mine.upload(path, new Blob([new Uint8Array(10485761)]), opts)).error?.statusCode,
    ).toBe('413');
    expect(
      (await mine.upload(path, new Blob(['x'], { type: 'application/pdf' }), opts)).error
        ?.statusCode,
    ).toBe('415');
    // The multipart part carries the Blob's own type, so an untyped Blob is refused whatever the option says.
    expect((await mine.upload(path, new Blob(['x']), opts)).error?.statusCode).toBe('415');
    expect(fake.objects()).toHaveLength(0);
  });

  it('shows, returns and removes only the own folder', async () => {
    const { backend, fake } = setup();
    await world(backend, TEST_USER);
    const path = `${TEST_USER}/${W}/${F1}.csv`;
    fake.put('source-csv', path, 'mine');
    fake.put('source-csv', `${OTHER_USER}/x/${F2}.csv`, 'theirs');
    const mine = fake.storage(TEST_USER).from('source-csv');
    const theirs = fake.storage(OTHER_USER).from('source-csv');
    const sort = { column: 'name', order: 'asc' } as const;

    expect((await mine.list(TEST_USER, { limit: 100, offset: 0, sortBy: sort })).data).toEqual([
      expect.objectContaining({ name: W, id: null }),
    ]);
    expect(
      (await mine.list(`${TEST_USER}/${W}`, { limit: 100, offset: 0, sortBy: sort })).data,
    ).toEqual([expect.objectContaining({ name: `${F1}.csv`, metadata: { size: 4 } })]);
    // A listing of another user's folder is empty, not an error.
    expect((await mine.list(OTHER_USER, { limit: 100, offset: 0, sortBy: sort })).data).toEqual([]);
    expect((await theirs.list(TEST_USER, { limit: 100, offset: 0, sortBy: sort })).data).toEqual(
      [],
    );
    expect((await theirs.download(path)).error).not.toBeNull();
    expect((await mine.download(path)).data).not.toBeNull();

    // A removal of a foreign or missing path answers success with nothing removed.
    expect(await theirs.remove([path])).toEqual({ data: [], error: null });
    expect(fake.objects()).toHaveLength(2);
    expect(await mine.remove([`${OTHER_USER}/x/${F2}.csv`])).toEqual({ data: [], error: null });
    expect(fake.objects()).toHaveLength(2);
    expect((await mine.remove([path])).data).toEqual([{ name: path }]);
    expect(fake.objects()).toHaveLength(1);
  });

  it('pages a listing with limit and offset', async () => {
    const { fake } = setup();
    for (let i = 0; i < 5; i += 1) fake.put('backups', `${TEST_USER}/f${String(i)}.json`, 'x');
    const b = fake.storage(TEST_USER).from('backups');
    const names = async (offset: number) =>
      (
        (await b.list(TEST_USER, { limit: 2, offset, sortBy: { column: 'name', order: 'asc' } }))
          .data ?? []
      ).map((e) => e.name);
    expect(await names(0)).toEqual(['f0.json', 'f1.json']);
    expect(await names(4)).toEqual(['f4.json']);
  });

  it('can answer a failure, and can store the object before answering one', async () => {
    const { backend, fake } = setup();
    await world(backend, TEST_USER);
    await backend.client(TEST_USER).from('source_files').insert(fileRow(TEST_USER));
    const path = `${TEST_USER}/${W}/${F1}.csv`;
    const opts = { contentType: 'text/csv', upsert: false } as const;
    const bucket = fake.storage(TEST_USER).from('source-csv');
    fake.failNext({
      operation: 'upload',
      error: { name: 'StorageApiError', message: 'x', status: 402, statusCode: '402' },
    });
    expect((await bucket.upload(path, csv(), opts)).error?.status).toBe(402);
    expect(fake.objects()).toHaveLength(0);
    fake.failNext({ operation: 'upload', commit: true, error: { message: 'lost', status: 0 } });
    expect((await bucket.upload(path, csv(), opts)).error).not.toBeNull();
    expect(fake.objects()).toHaveLength(1);
  });
});
