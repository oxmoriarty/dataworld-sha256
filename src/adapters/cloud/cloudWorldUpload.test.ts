import { describe, expect, it } from 'vitest';
import { TEST_USER, OTHER_USER, createFakeCloud } from '../../testing/fakeCloud';
import { NETWORK_FAILURE, createFakeSupabase, type FakeSupabase } from '../../testing/fakeSupabase';
import {
  W1,
  W2,
  bigWorld,
  error,
  expectSameWorld,
  fromInput,
  value,
} from '../../testing/cloudWorldFixtures';
import type { CloudClient } from './cloudClient';
import { viemKeccak256 } from '../chain/keccak';
import { createCloudRepositories } from './cloudRepositories';
import type { CloudErrorClassification } from './classifyCloudError';
import { MIN_WRITE_CHUNK, STALE_UPLOAD_MS } from './cloudWorldRepository';

// Upload of cloud worlds against the in-repo fake (P16.7). The fake re-states the
// migrations; nothing here proves the live project behaves the same (docs/pending-live-checks.md).
const DAY = STALE_UPLOAD_MS;
const T0 = Date.UTC(2026, 0, 1);

function setup(options: Parameters<typeof createFakeSupabase>[0] = {}) {
  const backend = createFakeSupabase({ now: () => T0, ...options });
  const seen: CloudErrorClassification[] = [];
  const { repos } = createFakeCloud({ backend, onCloudError: (c) => seen.push(c) });
  return { backend, repos, seen };
}

const inserts = (b: FakeSupabase, table: string) =>
  b.calls.filter((c) => c.operation === 'insert' && c.table === table);
const sizes = (b: FakeSupabase, table: string, failed: boolean): number[] =>
  inserts(b, table)
    .filter((c) => c.failed === failed)
    .map((c) => c.rows);

describe('uploading a 2,000-node world', () => {
  it('inserts entities then relationships in 500-row chunks, completes, and loads equal', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(2000, 500);
    const created = value(await repos.worlds.createWorld(input));
    expectSameWorld(created, input);

    const writes = backend.calls
      .filter((c) => c.operation === 'insert' || c.operation === 'update')
      .map((c) => `${c.operation}:${c.table}:${String(c.rows)}`);
    expect(writes).toEqual([
      'insert:worlds:1',
      'insert:entities:500',
      'insert:entities:500',
      'insert:entities:500',
      'insert:entities:500',
      'insert:relationships:500',
      'insert:relationships:500',
      'insert:relationships:500',
      'insert:relationships:500',
      'insert:relationships:499',
      'update:worlds:0',
    ]);
    expect(backend.rows('worlds')[0]).toMatchObject({
      import_status: 'complete',
      entity_count: 2000,
      relationship_count: 2499,
      revision: 1,
    });

    // Fetched again, page by page, it is the same world.
    backend.clearCalls();
    expectSameWorld(value(await repos.worlds.getWorld(W1)), input);
    expect(value(await repos.worlds.listWorlds()).map((w) => w.id)).toEqual([W1]);
  });
});

describe('re-running an interrupted upload', () => {
  it('after a failed relationship chunk, inserts no entity again and finishes', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(1200, 0);
    backend.failNext({
      table: 'relationships',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    expect(error(await repos.worlds.createWorld(input)).kind).toBe('unavailable');
    expect(backend.rows('entities')).toHaveLength(1200);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'uploading' });
    expect(value(await repos.worlds.listWorlds())).toEqual([]);

    backend.clearCalls();
    expectSameWorld(value(await repos.worlds.createWorld(input)), input);
    expect(inserts(backend, 'entities')).toEqual([]);
    expect(sizes(backend, 'relationships', false)).toEqual([500, 500, 199]);
    expect(backend.rows('entities')).toHaveLength(1200);
    expect(backend.rows('relationships')).toHaveLength(1199);
  });

  it('after a partial entity upload, sends only the missing rows', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(1300, 0);
    // What an interrupted run leaves behind: the world row and the first 700 entities.
    const db = backend.client(TEST_USER);
    const created = await db.from('worlds').insert({
      id: W1,
      name: input.name,
      description: input.description ?? null,
      source_label: input.sourceLabel,
      is_synthetic: input.isSynthetic,
      flow_types: input.flowTypes,
      entity_count: 1300,
      relationship_count: 1299,
    });
    expect(created.error).toBeNull();
    const rows = fromInput(input).entities.slice(0, 700);
    expect((await db.from('entities').insert(rows)).error).toBeNull();

    backend.clearCalls();
    expectSameWorld(value(await repos.worlds.createWorld(input)), input);
    expect(sizes(backend, 'entities', false)).toEqual([500, 100]);
    expect(sizes(backend, 'relationships', false)).toEqual([500, 500, 299]);
    expect(backend.rows('entities')).toHaveLength(1300);
  });

  it('never leaves a duplicate when the same upload is run three times', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(30, 3);
    for (let i = 0; i < 3; i += 1)
      expectSameWorld(value(await repos.worlds.createWorld(input)), input);
    expect(backend.rows('entities')).toHaveLength(30);
    expect(backend.rows('relationships')).toHaveLength(32);
    expect(backend.rows('worlds')[0]).toMatchObject({ revision: 1, import_status: 'complete' });
  });

  it('refuses to resume into a world whose stored rows differ from the input', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(10, 0);
    backend.failNext({
      table: 'relationships',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
    error(await repos.worlds.createWorld(input));
    const before = JSON.stringify(backend.rows('entities'));

    // Same id, different metadata.
    expect(error(await repos.worlds.createWorld({ ...input, name: 'Other' }))).toMatchObject({
      kind: 'conflict',
      reason: 'already_exists',
    });
    // Same id and metadata, but an entity differs.
    const changed = {
      ...input,
      entities: input.entities.map((e, i) => (i === 3 ? { ...e, name: 'changed' } : e)),
    };
    expect(error(await repos.worlds.createWorld(changed)).kind).toBe('conflict');
    // Same counts, but a stored entity is not part of the input.
    const renamed = {
      ...input,
      entities: input.entities.map((e, i) => (i === 3 ? { ...e, key: 'zz' } : e)),
      relationships: [],
    };
    expect(error(await repos.worlds.createWorld({ ...renamed, name: input.name })).kind).toBe(
      'conflict',
    );
    expect(JSON.stringify(backend.rows('entities'))).toBe(before);
    expect(backend.calls.some((c) => c.operation === 'delete')).toBe(false);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'uploading' });
  });

  it('reports a taken id of another user as already_exists and touches nothing', async () => {
    const backend = createFakeSupabase({ now: () => T0 });
    const a = createFakeCloud({ backend, userId: TEST_USER }).repos;
    const b = createFakeCloud({ backend, userId: OTHER_USER }).repos;
    value(await a.worlds.createWorld(bigWorld(5)));
    const rowsBefore = JSON.stringify(backend.rows('entities'));
    expect(error(await b.worlds.createWorld(bigWorld(5)))).toMatchObject({
      kind: 'conflict',
      reason: 'already_exists',
    });
    expect(JSON.stringify(backend.rows('entities'))).toBe(rowsBefore);
    expect(
      backend.calls.filter((c) => c.user === OTHER_USER && c.operation !== 'select'),
    ).toHaveLength(1);
  });
});

describe('a completion whose response is lost', () => {
  it('is recognised in the same call: the world is complete, so the call succeeds', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(20, 2);
    backend.failNext({
      table: 'worlds',
      operation: 'update',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    expectSameWorld(value(await repos.worlds.createWorld(input)), input);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete', revision: 1 });
    expect(backend.calls.some((c) => c.operation === 'delete')).toBe(false);
  });

  it('is recognised on the next run when the verification read also fails', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(20, 2);
    backend.failNext({
      table: 'worlds',
      operation: 'update',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    backend.failNext({ table: 'worlds', operation: 'select', status: 0, error: NETWORK_FAILURE });
    expect(error(await repos.worlds.createWorld(input)).kind).toBe('unavailable');
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete' });

    backend.clearCalls();
    expectSameWorld(value(await repos.worlds.createWorld(input)), input);
    // Nothing was written, and the revision was not bumped.
    expect(backend.calls.filter((c) => c.operation !== 'select')).toHaveLength(1); // the world insert that hit 23505
    expect(backend.rows('worlds')[0]).toMatchObject({ revision: 1 });
  });

  it('does not adopt a complete world with different content', async () => {
    const { repos } = setup();
    const input = bigWorld(5, 0);
    value(await repos.worlds.createWorld(input));
    expect(error(await repos.worlds.createWorld({ ...input, description: 'x' })).kind).toBe(
      'conflict',
    );
    const other = { ...input, entities: input.entities.slice(0, 4), relationships: [] };
    expect(error(await repos.worlds.createWorld(other)).kind).toBe('conflict');
  });
});

describe('the database counts rows when an upload completes (world_import_guard)', () => {
  it('rejects a completion whose declared counts differ from the stored rows', async () => {
    const { backend } = setup();
    const db = backend.client(TEST_USER);
    const input = bigWorld(4, 0);
    const world = {
      id: W1,
      name: 'n',
      source_label: 's',
      is_synthetic: false,
      entity_count: 4,
      relationship_count: 3,
    };
    expect((await db.from('worlds').insert(world)).error).toBeNull();
    expect(
      (await db.from('entities').insert(fromInput(input).entities.slice(0, 3))).error,
    ).toBeNull();
    const done = await db
      .from('worlds')
      .update({ import_status: 'complete', dataset_hash: `0x${'1'.repeat(64)}` })
      .eq('id', W1);
    expect(done.error?.code).toBe('23514');
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'uploading' });
    // Rows are refused once the world is complete (R-14.3 AC1).
    expect(backend.rows('entities')).toHaveLength(3);
  });

  it('turns that rejection into an integrity error, leaves the world uploading, and a re-run repairs it', async () => {
    const backend = createFakeSupabase({ now: () => T0 });
    const inner = backend.client(TEST_USER);
    // A client that loses a stored row just before the completing update.
    const client: CloudClient = {
      from: (name) => {
        const t = inner.from(name);
        if (name !== 'worlds') return t;
        return {
          ...t,
          update: (v) => {
            backend.remove('entities', (r) => r.key === 'e000002');
            return t.update(v);
          },
        };
      },
    };
    const lossy = createCloudRepositories({ client, userId: TEST_USER, keccak256: viemKeccak256 });
    const input = bigWorld(5, 0);
    expect(error(await lossy.worlds.createWorld(input))).toMatchObject({
      kind: 'integrity',
      resource: 'world',
    });
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'uploading' });

    const { repos } = createFakeCloud({ backend });
    expectSameWorld(value(await repos.worlds.createWorld(input)), input);
  });

  it('refuses rows into a complete world, and a second completion changes nothing', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(3, 0);
    value(await repos.worlds.createWorld(input));
    const db = backend.client(TEST_USER);
    const late = await db.from('entities').insert(fromInput(bigWorld(4, 0)).entities.slice(3));
    expect(late.error?.code).toBe('23514');
    const again = await db.from('worlds').update({ entity_count: 9 }).eq('id', W1);
    expect(again.error?.code).toBe('23514');
  });
});

describe('a request that is too large', () => {
  const rowBytes = JSON.stringify(fromInput(bigWorld(1)).entities[0]).length;

  it('halves the chunk, resends the same rows, and keeps the smaller size', async () => {
    // Room for about 150 entity rows per request.
    const { backend, repos, seen } = setup({ maxRequestBytes: rowBytes * 150 });
    const input = bigWorld(1000, 0);
    expectSameWorld(value(await repos.worlds.createWorld(input)), input);
    expect(sizes(backend, 'entities', true)).toEqual([500, 250]);
    const ok = sizes(backend, 'entities', false);
    expect(ok.slice(0, 7)).toEqual([125, 125, 125, 125, 125, 125, 125]);
    expect(ok.reduce((a, b) => a + b, 0)).toBe(1000);
    // Relationships use the size already reached; they are smaller rows, so no further halving.
    expect(sizes(backend, 'relationships', false).every((n) => n <= 125)).toBe(true);
    expect(seen.map((c) => c.class)).toEqual(['too_large', 'too_large']);
    expect(backend.rows('entities')).toHaveLength(1000);
  });

  it('stops at 25 rows, keeps the world uploading, and a later run with room succeeds', async () => {
    const small = setup({ maxRequestBytes: rowBytes * 10 });
    const input = bigWorld(200, 0);
    expect(error(await small.repos.worlds.createWorld(input)).kind).toBe('unavailable');
    expect(sizes(small.backend, 'entities', true)).toEqual([
      200,
      200,
      125,
      62,
      31,
      MIN_WRITE_CHUNK,
    ]);
    expect(small.seen.at(-1)).toMatchObject({ class: 'too_large', reason: 'request_too_large' });
    expect(small.backend.rows('entities')).toHaveLength(0);
    expect(small.backend.rows('worlds')[0]).toMatchObject({ import_status: 'uploading' });
    expect(small.backend.calls.some((c) => c.operation === 'delete')).toBe(false);

    // With no request limit (a fresh backend) the same input uploads.
    const roomy = setup();
    expectSameWorld(value(await roomy.repos.worlds.createWorld(input)), input);
  });
});

describe('removing stale uploading worlds (design 5.5)', () => {
  async function leave(backend: FakeSupabase, id: string): Promise<void> {
    const r = await backend
      .client(TEST_USER)
      .from('worlds')
      .insert({
        id,
        name: id.slice(0, 4),
        source_label: 's',
        is_synthetic: false,
      });
    expect(r.error).toBeNull();
  }

  it('deletes only old uploading worlds that have no pending work', async () => {
    let clock = T0;
    const backend = createFakeSupabase({ now: () => clock });
    const { repos } = createFakeCloud({ backend });
    const ids = [1, 2, 3, 4].map((n) => `0000000${String(n)}-0000-4000-8000-000000000000`);
    const [oldId, pendingId, throwsId, youngId] = ids as [string, string, string, string];
    await leave(backend, oldId);
    await leave(backend, pendingId);
    await leave(backend, throwsId);
    clock = T0 + DAY - 1000;
    await leave(backend, youngId);
    value(await repos.worlds.createWorld(bigWorld(3, 0, W2))); // complete: never touched

    const asked: string[] = [];
    const removed = value(
      await repos.worlds.removeStaleUploads({
        now: T0 + DAY + 1,
        hasPendingWork: (id) => {
          asked.push(id);
          if (id === throwsId) throw new Error('cannot tell');
          return id === pendingId;
        },
      }),
    );
    expect(removed).toEqual([oldId]);
    expect(asked.sort()).toEqual([oldId, pendingId, throwsId].sort());
    expect(
      backend
        .rows('worlds')
        .map((r) => r.id)
        .sort(),
    ).toEqual([pendingId, throwsId, youngId, W2].sort());
  });

  it('never deletes a world that completed after it was listed, and never touches another user', async () => {
    const backend = createFakeSupabase({ now: () => T0 });
    const mine = createFakeCloud({ backend, userId: TEST_USER }).repos;
    const theirs = backend.client(OTHER_USER);
    await theirs.from('worlds').insert({
      id: W2,
      name: 'theirs',
      source_label: 's',
      is_synthetic: false,
    });
    value(await mine.worlds.createWorld(bigWorld(3, 0)));
    const removed = value(
      await mine.worlds.removeStaleUploads({ now: T0 + 10 * DAY, hasPendingWork: () => false }),
    );
    expect(removed).toEqual([]);
    expect(backend.rows('worlds')).toHaveLength(2);
  });
});
