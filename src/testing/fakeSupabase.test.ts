import { describe, expect, it } from 'vitest';
import type { CloudClient } from '../adapters/cloud/cloudClient';
import {
  NETWORK_FAILURE,
  createFakeSupabase,
  pgJsonbText,
  type FakeSupabase,
} from './fakeSupabase';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const W1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const W2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const E1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const HASH = `0x${'ab'.repeat(32)}`;
const ADDR = `0x${'a'.repeat(40)}`;

const world = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: 'W',
  source_label: 'S',
  is_synthetic: false,
  ...extra,
});
const entity = (worldId: string, key: string, extra: Record<string, unknown> = {}) => ({
  world_id: worldId,
  key,
  type: 't',
  type_label: 'T',
  name: 'n',
  ...extra,
});
const event = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  event_type: 'scenario_report',
  canonical_json: '{}',
  salt: HASH,
  event_hash: HASH,
  ...extra,
});
const tx = (id: string, eventId: string, extra: Record<string, unknown> = {}) => ({
  id,
  event_id: eventId,
  contract_address: ADDR,
  submitter_address: ADDR,
  tx_hash: HASH,
  ...extra,
});

function setup(options: Parameters<typeof createFakeSupabase>[0] = {}): {
  fake: FakeSupabase;
  db: CloudClient;
  other: CloudClient;
  anon: CloudClient;
} {
  const fake = createFakeSupabase({ now: () => Date.UTC(2026, 0, 1), ...options });
  return { fake, db: fake.client(U1), other: fake.client(U2), anon: fake.client(null) };
}

async function ok(q: PromiseLike<{ error: unknown; data: unknown; status: number }>) {
  const r = await q;
  expect(r.error).toBeNull();
  return r;
}

async function fails(
  q: PromiseLike<{ error: { code: string } | null; status: number }>,
  code: string,
) {
  const r = await q;
  expect(r.error?.code).toBe(code);
  return r;
}

describe('fake PostgREST: privileges and RLS', () => {
  it('refuses the anon role everywhere with 42501 and status 401', async () => {
    const { anon } = setup();
    const r = await fails(anon.from('worlds').select('*'), '42501');
    expect(r.status).toBe(401);
    await fails(anon.from('worlds').insert(world(W1)), '42501');
    await fails(anon.from('provenance_events').delete().eq('id', W1), '42501');
  });

  it("shows, updates and deletes only the caller's rows", async () => {
    const { db, other } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    expect((await ok(other.from('worlds').select('*'))).data).toEqual([]);
    expect(
      (await ok(other.from('worlds').update({ name: 'x' }).eq('id', W1).select('id'))).data,
    ).toEqual([]);
    expect((await ok(other.from('worlds').delete().eq('id', W1).select('id'))).data).toEqual([]);
    expect(((await ok(db.from('worlds').select('name'))).data as unknown[]).length).toBe(1);
  });

  it('refuses an insert for another user with 42501 (RLS WITH CHECK)', async () => {
    const { db } = setup();
    const r = await fails(db.from('worlds').insert(world(W1, { user_id: U2 })), '42501');
    expect(r.status).toBe(403);
  });

  it('applies the insert policies: worlds start uploading, transactions start pending', async () => {
    const { db } = setup();
    await fails(db.from('worlds').insert(world(W1, { import_status: 'complete' })), '42501');
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('provenance_events').insert(event(E1)));
    await fails(db.from('anchor_transactions').insert(tx(W2, E1, { receipt: 'success' })), '42501');
  });

  it('enforces column grants: no update of other columns, none at all on immutable tables', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await fails(db.from('worlds').update({ revision: 9 }).eq('id', W1), '42501');
    await fails(db.from('worlds').update({ user_id: U2 }).eq('id', W1), '42501');
    await ok(db.from('provenance_events').insert(event(E1)));
    await fails(db.from('provenance_events').update({ salt: HASH }).eq('id', E1), '42501');
    await fails(db.from('entities').delete().eq('key', 'a'), '42501');
    await fails(db.from('verification_checks').delete().eq('id', E1), '42501');
  });
});

describe('fake PostgREST: constraints', () => {
  it('reports primary key and unique violations as 23505 with the constraint name', async () => {
    const { db } = setup();
    await ok(db.from('provenance_events').insert(event(E1)));
    const dupId = await fails(
      db.from('provenance_events').insert(event(E1, { event_hash: `0x${'cd'.repeat(32)}` })),
      '23505',
    );
    expect(dupId.status).toBe(409);
    const dupHash = await db.from('provenance_events').insert(event(W1));
    expect(dupHash.error?.code).toBe('23505');
    expect(dupHash.error?.message).toContain('provenance_events_user_hash_key');
  });

  it('keeps unique constraints per user', async () => {
    const { db, other } = setup();
    await ok(db.from('provenance_events').insert(event(E1)));
    await ok(other.from('provenance_events').insert(event(W1)));
  });

  it('reports CHECK violations as 23514 and not-null violations as 23502', async () => {
    const { db } = setup();
    await fails(db.from('worlds').insert(world(W1, { name: '' })), '23514');
    await fails(db.from('worlds').insert(world(W1, { name: 'n'.repeat(121) })), '23514');
    await fails(db.from('worlds').insert(world(W1, { dataset_hash: 'nope' })), '23514');
    await fails(
      db.from('worlds').insert({ id: W1, source_label: 'S', is_synthetic: false }),
      '23502',
    );
    await fails(
      db.from('provenance_events').insert(event(E1, { salt: `0x${'11'.repeat(16)}` })),
      '23514',
    );
  });

  it('counts characters, not bytes or UTF-16 units, in length checks', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1, { name: '😀'.repeat(120) })));
    await fails(db.from('worlds').insert(world(W2, { name: '😀'.repeat(121) })), '23514');
  });

  it('checks the jsonb text size of attributes (8,592 bytes)', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('entities').insert(entity(W1, 'a', { attributes: { a: 'x'.repeat(8583) } })));
    await fails(
      db.from('entities').insert(entity(W1, 'b', { attributes: { a: 'x'.repeat(8584) } })),
      '23514',
    );
    await fails(db.from('entities').insert(entity(W1, 'c', { attributes: ['x'] })), '23514');
  });

  it('enforces foreign keys, with MATCH SIMPLE for a null column', async () => {
    const { db, other } = setup();
    await fails(db.from('entities').insert(entity(W1, 'a')), '23503');
    await ok(db.from('worlds').insert(world(W1)));
    await fails(other.from('entities').insert(entity(W1, 'a')), '23503'); // another owner's world
    await ok(db.from('provenance_events').insert(event(E1, { world_id: null })));
    await fails(
      db
        .from('provenance_events')
        .insert(event(W2, { world_id: W2, event_hash: `0x${'cd'.repeat(32)}` })),
      '23503',
    );
    await fails(db.from('anchor_transactions').insert(tx(W2, W2)), '23503');
  });

  it('rejects a relationship that points to a missing entity', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('entities').insert(entity(W1, 'a')));
    const rel = {
      world_id: W1,
      key: 'r',
      source_key: 'a',
      destination_key: 'zzz',
      type: 't',
      type_label: 'T',
    };
    await fails(db.from('relationships').insert(rel), '23503');
    await ok(db.from('relationships').insert({ ...rel, destination_key: 'a' }));
  });

  it('is atomic: a failing row in a multi-row insert leaves nothing behind', async () => {
    const { db, fake } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await fails(
      db.from('entities').insert([entity(W1, 'a'), entity(W1, 'b'), entity(W1, 'a')]),
      '23505',
    );
    expect(fake.rows('entities')).toHaveLength(0);
    await fails(
      db.from('entities').insert([entity(W1, 'a'), entity(W1, 'b', { name: '' })]),
      '23514',
    );
    expect(fake.rows('entities')).toHaveLength(0);
  });

  it('reports unknown columns and tables the way PostgREST does', async () => {
    const { db } = setup();
    await fails(db.from('worlds').insert({ ...world(W1), nope: 1 }), 'PGRST204');
    await fails(db.from('worlds').select('nope'), '42703');
    const missing = await fails(db.from('scenario_results').select('*'), 'PGRST205');
    expect(missing.status).toBe(404);
  });
});

describe('fake PostgREST: types', () => {
  it('refuses a malformed uuid with 22P02, in a body and in a filter', async () => {
    const { db } = setup();
    await fails(db.from('worlds').insert(world('not-a-uuid')), '22P02');
    const r = await fails(db.from('worlds').select('*').eq('id', 'world-1'), '22P02');
    expect(r.status).toBe(400);
  });

  it('refuses NUL (22P05) and lone surrogates (22P02) in text and jsonb', async () => {
    const { db } = setup();
    await fails(db.from('worlds').insert(world(W1, { name: 'a\u0000b' })), '22P05');
    await ok(db.from('worlds').insert(world(W1)));
    await fails(
      db.from('entities').insert(entity(W1, 'a', { attributes: { k: 'v\u0000' } })),
      '22P05',
    );
    await fails(
      db.from('entities').insert(entity(W1, 'a', { attributes: { 'k\u0000': 'v' } })),
      '22P05',
    );
    await fails(db.from('entities').insert(entity(W1, 'a', { name: 'x\ud800' })), '22P02');
    await fails(
      db.from('entities').insert(entity(W1, 'a', { attributes: { k: '\udc00' } })),
      '22P02',
    );
    await ok(
      db
        .from('entities')
        .insert(entity(W1, 'a', { name: '😀', attributes: { k: '\ud83d\ude00' } })),
    );
  });

  it('returns bigint as a JSON number (rounded above 2^53) unless the select casts to text', async () => {
    const { db } = setup();
    await ok(db.from('provenance_events').insert(event(E1)));
    await ok(db.from('anchor_transactions').insert(tx(W1, E1)));
    await ok(
      db
        .from('anchor_transactions')
        .update({ receipt: 'success', block_number: '9007199254740993' })
        .eq('id', W1),
    );
    const plain = (await ok(db.from('anchor_transactions').select('block_number').maybeSingle()))
      .data as { block_number: unknown };
    expect(typeof plain.block_number).toBe('number');
    expect(plain.block_number).toBe(9007199254740992);
    const text = (
      await ok(db.from('anchor_transactions').select('block_number::text').maybeSingle())
    ).data as { block_number: unknown };
    expect(text.block_number).toBe('9007199254740993');
    const aliased = (
      await ok(db.from('anchor_transactions').select('b:block_number::text,id').maybeSingle())
    ).data;
    expect(aliased).toEqual({ b: '9007199254740993', id: W1 });
    await fails(db.from('anchor_transactions').select('block_number::int').maybeSingle(), '42846');
  });

  it('reads and writes bigint from strings and numbers, with range errors', async () => {
    const { db } = setup();
    await ok(db.from('provenance_events').insert(event(E1)));
    const check = (id: string, extra: Record<string, unknown>) => ({
      id,
      event_id: E1,
      contract_address: ADDR,
      submitter_address: ADDR,
      result: 'match',
      block_number: '1',
      ...extra,
    });
    await ok(
      db.from('verification_checks').insert(check(W1, { block_number: '9223372036854775807' })),
    );
    await fails(
      db.from('verification_checks').insert(check(W2, { block_number: '9223372036854775808' })),
      '22003',
    );
    await fails(db.from('verification_checks').insert(check(W2, { block_number: 'abc' })), '22P02');
    await fails(db.from('verification_checks').insert(check(W2, { block_number: '-1' })), '23514');
    await fails(db.from('verification_checks').insert(check(W2, { block_number: 1.5 })), '22P02');
  });

  it('returns timestamptz like PostgREST: ISO text with microseconds and +00:00', async () => {
    const { db } = setup({ now: () => Date.UTC(2026, 0, 2, 3, 4, 5, 120) });
    await ok(db.from('worlds').insert(world(W1)));
    await ok(
      db.from('worlds').insert(world(W2, { created_at: '2026-05-06T07:08:09.123456+02:00' })),
    );
    const rows = (await ok(db.from('worlds').select('id,created_at').order('id'))).data as {
      id: string;
      created_at: string;
    }[];
    expect(rows[0]?.created_at).toBe('2026-01-02T03:04:05.12+00:00');
    expect(rows[1]?.created_at).toBe('2026-05-06T05:08:09.123456+00:00');
    await fails(db.from('worlds').insert(world(E1, { created_at: 'yesterday' })), '22007');
    await fails(
      db.from('worlds').insert(world(E1, { created_at: '2026-02-30T00:00:00Z' })),
      '22008',
    );
  });

  it('makes server timestamps strictly increasing, even on a frozen clock', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('worlds').insert(world(W2)));
    const rows = (await ok(db.from('worlds').select('created_at').order('created_at'))).data as {
      created_at: string;
    }[];
    expect(rows[0]?.created_at).not.toBe(rows[1]?.created_at);
  });

  it('normalizes jsonb: shorter keys first, then bytewise, and prints it like jsonb::text', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(
      db
        .from('entities')
        .insert(entity(W1, 'a', { attributes: { zz: '1', b: '2', a: '3', aaa: '4' } })),
    );
    const got = (await ok(db.from('entities').select('attributes').maybeSingle())).data as {
      attributes: object;
    };
    expect(Object.keys(got.attributes)).toEqual(['a', 'b', 'zz', 'aaa']);
    expect(pgJsonbText(got.attributes)).toBe('{"a": "3", "b": "2", "zz": "1", "aaa": "4"}');
    expect(pgJsonbText({ n: 1e21, m: [true, null, 'x'] })).toBe(
      '{"m": [true, null, "x"], "n": 1000000000000000000000}',
    );
  });

  it('keeps an own "__proto__" key in jsonb as data', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    const attributes = JSON.parse('{"__proto__":"x"}') as object;
    await ok(db.from('entities').insert(entity(W1, 'a', { attributes })));
    const got = (await ok(db.from('entities').select('attributes').maybeSingle())).data as {
      attributes: object;
    };
    expect(Object.getOwnPropertyDescriptor(got.attributes, '__proto__')?.value).toBe('x');
  });
});

describe('fake PostgREST: reads', () => {
  it('filters, orders and ranges', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    for (const k of ['c', 'a', 'b']) await ok(db.from('entities').insert(entity(W1, k)));
    const keys = async (q: PromiseLike<{ data: unknown }>) =>
      ((await q).data as { key: string }[]).map((r) => r.key);
    expect(await keys(db.from('entities').select('key').order('key'))).toEqual(['a', 'b', 'c']);
    expect(
      await keys(db.from('entities').select('key').order('key', { ascending: false })),
    ).toEqual(['c', 'b', 'a']);
    expect(await keys(db.from('entities').select('key').order('key').range(1, 1))).toEqual(['b']);
    expect(
      await keys(db.from('entities').select('key').in('key', ['a', 'c']).order('key')),
    ).toEqual(['a', 'c']);
    expect(await keys(db.from('entities').select('key').eq('key', 'zzz'))).toEqual([]);
    expect(
      await keys(db.from('entities').select('key').is('description', null).order('key')),
    ).toEqual(['a', 'b', 'c']);
  });

  it('returns results with no order in insertion order, or reversed on request', async () => {
    for (const [order, expected] of [
      ['insertion', ['c', 'a', 'b']],
      ['reverse', ['b', 'a', 'c']],
    ] as const) {
      const { db } = setup({ unorderedOrder: order });
      await ok(db.from('worlds').insert(world(W1)));
      for (const k of ['c', 'a', 'b']) await ok(db.from('entities').insert(entity(W1, k)));
      expect(
        ((await db.from('entities').select('key')).data as { key: string }[]).map((r) => r.key),
      ).toEqual([...expected]);
    }
  });

  it('caps every read at maxRows, like PostgREST db-max-rows', async () => {
    const { db, fake } = setup({ maxRows: 3 });
    expect(fake.maxRows).toBe(3);
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('entities').insert(['a', 'b', 'c', 'd', 'e'].map((k) => entity(W1, k))));
    expect(((await db.from('entities').select('key').order('key')).data as unknown[]).length).toBe(
      3,
    );
    expect(
      ((await db.from('entities').select('key').order('key').range(0, 99)).data as unknown[])
        .length,
    ).toBe(3);
    expect(
      ((await db.from('entities').select('key').order('key').range(3, 99)).data as unknown[])
        .length,
    ).toBe(2);
  });

  it('answers single and maybeSingle like PostgREST (PGRST116)', async () => {
    const { db } = setup();
    expect((await db.from('worlds').select('*').maybeSingle()).data).toBeNull();
    const none = await fails(db.from('worlds').select('*').single(), 'PGRST116');
    expect(none.status).toBe(406);
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('worlds').insert(world(W2)));
    await fails(db.from('worlds').select('*').maybeSingle(), 'PGRST116');
    const one = await ok(db.from('worlds').select('id').eq('id', W1).single());
    expect(one.data).toEqual({ id: W1 });
  });

  it('returns rows from insert, update and delete only when asked, with the right status', async () => {
    const { db } = setup();
    const created = await ok(db.from('worlds').insert(world(W1)));
    expect([created.status, created.data]).toEqual([201, null]);
    const returned = await ok(db.from('worlds').insert(world(W2)).select('id'));
    expect([returned.status, returned.data]).toEqual([201, [{ id: W2 }]]);
    const updated = await ok(db.from('worlds').update({ name: 'N' }).eq('id', W1));
    expect([updated.status, updated.data]).toEqual([204, null]);
    const back = await ok(
      db.from('worlds').update({ name: 'M' }).eq('id', W1).select('name,revision'),
    );
    // The world is still uploading: worlds_bump_revision has WHEN (old.import_status = 'complete').
    expect(back.data).toEqual([{ name: 'M', revision: 1 }]);
    expect((await ok(db.from('worlds').delete().eq('id', W2).select('id'))).data).toEqual([
      { id: W2 },
    ]);
    expect((await ok(db.from('worlds').delete().eq('id', W2).select('id'))).data).toEqual([]);
  });
});

describe('fake PostgREST: triggers', () => {
  it('bumps the revision on every update of a complete world, and of scenarios', async () => {
    const { db } = setup();
    const revision = async (): Promise<number> =>
      ((await db.from('worlds').select('revision').maybeSingle()).data as { revision: number })
        .revision;
    await ok(db.from('worlds').insert(world(W1)));
    // Updates while uploading, and the completing update, leave the revision at 1.
    await ok(db.from('worlds').update({ name: 'a' }).eq('id', W1));
    expect(await revision()).toBe(1);
    await ok(
      db.from('worlds').update({ import_status: 'complete', dataset_hash: HASH }).eq('id', W1),
    );
    expect(await revision()).toBe(1);
    await ok(db.from('worlds').update({ name: 'b' }).eq('id', W1));
    await ok(db.from('worlds').update({ name: 'c' }).eq('id', W1));
    expect(await revision()).toBe(3);
    // A complete world cannot go back to uploading to dodge a bump.
    await fails(db.from('worlds').update({ import_status: 'uploading' }).eq('id', W1), '23514');
    expect(await revision()).toBe(3);
    await ok(db.from('scenarios').insert({ id: E1, world_id: W1, name: 's' }));
    await ok(db.from('scenarios').update({ name: 't' }).eq('id', E1));
    expect(
      ((await db.from('scenarios').select('revision').maybeSingle()).data as { revision: number })
        .revision,
    ).toBe(2);
  });

  it('keeps one previous layout and bumps its revision', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('world_layouts').insert({ world_id: W1, positions: { a: [1, 2] } }));
    await ok(
      db
        .from('world_layouts')
        .update({ positions: { a: [3, 4] } })
        .eq('world_id', W1),
    );
    const row = (await ok(db.from('world_layouts').select('*').maybeSingle())).data as Record<
      string,
      unknown
    >;
    expect(row).toMatchObject({
      revision: 2,
      previous_revision: 1,
      positions: { a: [3, 4] },
      previous_positions: { a: [1, 2] },
    });
  });

  it('accepts entities only while the world is uploading, and completes only with matching counts and a hash', async () => {
    const { db } = setup();
    await ok(db.from('worlds').insert(world(W1, { entity_count: 2 })));
    await ok(db.from('entities').insert([entity(W1, 'a'), entity(W1, 'b')]));
    await fails(
      db
        .from('worlds')
        .update({ import_status: 'complete', entity_count: 3, dataset_hash: HASH })
        .eq('id', W1),
      '23514',
    );
    await fails(db.from('worlds').update({ import_status: 'complete' }).eq('id', W1), '23514'); // no hash
    await ok(
      db.from('worlds').update({ import_status: 'complete', dataset_hash: HASH }).eq('id', W1),
    );
    await fails(db.from('entities').insert(entity(W1, 'c')), '23514');
    await fails(db.from('worlds').update({ entity_count: 5 }).eq('id', W1), '23514');
    await fails(db.from('worlds').update({ import_status: 'uploading' }).eq('id', W1), '23514');
    await ok(db.from('worlds').update({ name: 'renamed' }).eq('id', W1));
  });

  it('lets a transaction change once, pending to terminal, and only the receipt columns', async () => {
    const { db } = setup();
    await ok(db.from('provenance_events').insert(event(E1)));
    await ok(db.from('anchor_transactions').insert(tx(W1, E1)));
    await fails(db.from('anchor_transactions').update({ tx_hash: HASH }).eq('id', W1), '42501'); // not granted
    await fails(
      db.from('anchor_transactions').update({ receipt: 'pending' }).eq('id', W1),
      '23514',
    );
    await fails(db.from('anchor_transactions').update({ block_number: 5 }).eq('id', W1), '23514'); // pending with a block
    await ok(
      db.from('anchor_transactions').update({ receipt: 'success', block_number: 5 }).eq('id', W1),
    );
    await fails(
      db.from('anchor_transactions').update({ receipt: 'reverted' }).eq('id', W1),
      '23514',
    );
  });
});

describe('fake PostgREST: deletes', () => {
  it('cascades a world delete and sets provenance world_id to null, keeping the event', async () => {
    const { db, fake } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('entities').insert([entity(W1, 'a'), entity(W1, 'b')]));
    await ok(
      db.from('relationships').insert({
        world_id: W1,
        key: 'r',
        source_key: 'a',
        destination_key: 'b',
        type: 't',
        type_label: 'T',
      }),
    );
    await ok(db.from('world_layouts').insert({ world_id: W1 }));
    await ok(db.from('scenarios').insert({ id: E1, world_id: W1, name: 's' }));
    await ok(db.from('provenance_events').insert(event(W2, { world_id: W1 })));
    await ok(db.from('worlds').delete().eq('id', W1));
    for (const t of ['entities', 'relationships', 'world_layouts', 'scenarios'])
      expect(fake.rows(t)).toHaveLength(0);
    expect(fake.rows('provenance_events')).toHaveLength(1);
    expect(fake.rows('provenance_events')[0]).toMatchObject({ world_id: null, user_id: U1 });
  });

  it('cascades an event delete to its transactions and checks, which have no delete grant of their own', async () => {
    const { db, fake } = setup();
    await ok(db.from('provenance_events').insert(event(E1)));
    await ok(db.from('anchor_transactions').insert(tx(W1, E1)));
    await ok(db.from('provenance_events').delete().eq('id', E1));
    expect(fake.rows('anchor_transactions')).toHaveLength(0);
  });
});

describe('fake PostgREST: fault injection and call log', () => {
  it('fails the next matching requests with the given answer, then recovers', async () => {
    const { db, fake } = setup();
    fake.failNext({ table: 'worlds', operation: 'insert', status: 0, error: NETWORK_FAILURE });
    const first = await db.from('worlds').insert(world(W1));
    expect(first.status).toBe(0);
    expect(first.error?.message).toBe('TypeError: Failed to fetch');
    await ok(db.from('worlds').insert(world(W1)));
    fake.failNext({
      times: 2,
      status: 402,
      error: { code: '', message: 'x', details: '', hint: '' },
    });
    expect((await db.from('worlds').select('*')).status).toBe(402);
    expect((await db.from('entities').select('*')).status).toBe(402);
    expect((await db.from('entities').select('*')).status).toBe(200);
  });

  it('logs every call, including rows sent and failures', async () => {
    const { db, fake } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await db.from('worlds').insert(world(W1));
    expect(fake.calls.map((c) => [c.table, c.operation, c.rows, c.failed])).toEqual([
      ['worlds', 'insert', 1, false],
      ['worlds', 'insert', 1, true],
    ]);
  });
});

describe('upload test support', () => {
  it('answers an oversized insert with 413 and stores nothing', async () => {
    const { db, fake } = setup({ maxRequestBytes: 300 });
    await ok(db.from('worlds').insert(world(W1)));
    const rows = Array.from({ length: 10 }, (_, i) => entity(W1, `k${String(i)}`));
    const big = await db.from('entities').insert(rows);
    expect(big.status).toBe(413);
    expect(big.error?.message).toBe('Request Entity Too Large');
    expect(fake.rows('entities')).toHaveLength(0);
    await ok(db.from('entities').insert(rows.slice(0, 1)));
    expect(fake.rows('entities')).toHaveLength(1);
  });

  it('can commit a write and still answer with the injected failure', async () => {
    const { db, fake } = setup();
    fake.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    const lost = await db.from('worlds').insert(world(W1));
    expect(lost.error?.message).toBe(NETWORK_FAILURE.message);
    expect(fake.rows('worlds')).toHaveLength(1);
    // A committed write that the database would have refused still changes nothing.
    fake.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 0,
      error: NETWORK_FAILURE,
      commit: true,
    });
    await db.from('worlds').insert(world(W1));
    expect(fake.rows('worlds')).toHaveLength(1);
  });

  it('tamper and remove change stored rows without triggers, and clearCalls forgets calls', async () => {
    const { db, fake } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('entities').insert(entity(W1, 'a')));
    expect(
      fake.tamper(
        'entities',
        (r) => r.key === 'a',
        () => ({ name: 'changed' }),
      ),
    ).toBe(1);
    expect(fake.rows('entities')[0]).toMatchObject({ name: 'changed' });
    expect(fake.remove('entities', () => true)).toBe(1);
    expect(fake.rows('entities')).toHaveLength(0);
    fake.clearCalls();
    expect(fake.calls).toHaveLength(0);
  });
});

describe('fake PostgREST: exportState and restore', () => {
  it('a restored fake holds the same rows (bigint timestamps included) and keeps its counters', async () => {
    const { fake, db } = setup();
    await ok(db.from('worlds').insert(world(W1)));
    await ok(db.from('worlds').insert(world(W2, { name: 'Second' })));
    const text = fake.exportState();

    const again = createFakeSupabase({ now: () => Date.UTC(2026, 0, 1), restore: text });
    expect(again.rows('worlds')).toEqual(fake.rows('worlds'));
    const client = again.client(U1);
    const listed = await ok(client.from('worlds').select('id,name,created_at').order('name'));
    expect((listed.data as { id: string }[]).map((r) => r.id)).toEqual([W2, W1]);
    // A new row after the restore is later than the restored ones and does not clash.
    await ok(client.from('worlds').insert(world(E1, { name: 'Third' })));
    expect(again.rows('worlds')).toHaveLength(3);
    const restored = fake.rows('worlds').map((r) => r.created_at as bigint);
    const added = again.rows('worlds').find((r) => r.id === E1)?.created_at as bigint;
    for (const t of restored) expect(added).toBeGreaterThan(t);
  });
});
