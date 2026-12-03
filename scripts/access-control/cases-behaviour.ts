/**
 * Behaviour cases: import guard, immutability triggers, layout versioning, cascade and set-null,
 * no counting triggers, and session cases (R-19.1 AC2, R-14.1 AC8, R-14.3, R-14.4, R-14.5 AC1,
 * R-13.3 and R-13.2 as far as they are testable without a browser).
 */
import { check, ok, rejected, rows } from './assert.ts';
import type { Row } from './assert.ts';
import {
  completeWorld,
  createOpenWorld,
  reserveAndUploadBackup,
  reserveAndUploadSource,
} from './seed.ts';
import type { AccessCase, Actor, CaseContext } from './types.ts';

async function one(actor: Actor, table: string, filter: Row, what: string): Promise<Row> {
  const r = await rows(actor.client.from(table).select('*').match(filter), what);
  const first = r[0];
  if (r.length !== 1 || !first)
    throw new Error(`${what}: expected exactly one row, got ${String(r.length)}`);
  return first;
}

async function count(actor: Actor, table: string, filter: Row, what: string): Promise<number> {
  return (await rows(actor.client.from(table).select('*').match(filter), what)).length;
}

const importCases: AccessCase[] = [
  {
    id: 'import.happy_path',
    area: 'worlds',
    description:
      'Authenticated import: world uploading, entities, relationships, then complete with matching counts and a dataset hash',
    requirements: ['R-14.3', 'R-14.4', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await createOpenWorld(ctx, a.client, 'ac happy');
      await ok(
        a.client.from('relationships').insert({
          world_id: w.worldId,
          key: 'r1',
          source_key: w.keys[0],
          destination_key: w.keys[1],
          type: 't',
          type_label: 'T',
        }),
        'insert relationship',
      );
      const before = await one(a, 'worlds', { id: w.worldId }, 'world before');
      check(
        before.import_status === 'uploading' && before.user_id === a.id,
        'world did not start as uploading owned by A',
      );
      await ok(completeWorld(ctx, a.client, w.worldId, 2, 1), 'complete import');
      const after = await one(a, 'worlds', { id: w.worldId }, 'world after');
      check(after.import_status === 'complete', 'import_status is not complete');
      check(
        after.entity_count === 2 && after.relationship_count === 1,
        'declared counts were not stored',
      );
      check(typeof after.dataset_hash === 'string', 'dataset_hash was not stored');
      check(after.revision === 1, 'completion must not bump the revision');
      await ok(a.client.from('worlds').delete().eq('id', w.worldId), 'delete world');
    },
  },
  {
    id: 'import.count_mismatch',
    area: 'worlds',
    description:
      'Completion is rejected when declared counts differ from stored rows or the dataset hash is missing (world_import_guard)',
    requirements: ['R-14.3 AC1', 'R-14.4 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await createOpenWorld(ctx, a.client, 'ac mismatch');
      await rejected(
        completeWorld(ctx, a.client, w.worldId, 3, 0),
        'more entities declared than stored',
      );
      await rejected(
        completeWorld(ctx, a.client, w.worldId, 2, 1),
        'relationships declared but none stored',
      );
      await rejected(
        a.client
          .from('worlds')
          .update({ import_status: 'complete', entity_count: 2, relationship_count: 0 })
          .eq('id', w.worldId),
        'complete without dataset_hash',
      );
      const still = await one(a, 'worlds', { id: w.worldId }, 'world after rejections');
      check(
        still.import_status === 'uploading',
        'world left uploading state after a rejected completion',
      );
      await ok(completeWorld(ctx, a.client, w.worldId, 2, 0), 'complete with matching counts');
      await ok(a.client.from('worlds').delete().eq('id', w.worldId), 'delete world');
    },
  },
  {
    id: 'import.complete_is_final',
    area: 'worlds',
    description:
      'After completion no entity or relationship can be added, and status, counts and dataset hash cannot change',
    requirements: ['R-14.3 AC1', 'R-14.4 AC1', 'R-14.4 AC4'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await createOpenWorld(ctx, a.client, 'ac final');
      await ok(completeWorld(ctx, a.client, w.worldId, 2, 0), 'complete');
      await rejected(
        a.client.from('entities').insert({
          world_id: w.worldId,
          key: 'late',
          type: 't',
          type_label: 'T',
          name: 'late',
        }),
        'entity added after completion',
      );
      await rejected(
        a.client.from('relationships').insert({
          world_id: w.worldId,
          key: 'late',
          source_key: w.keys[0],
          destination_key: w.keys[1],
          type: 't',
          type_label: 'T',
        }),
        'relationship added after completion',
      );
      for (const patch of [
        { import_status: 'uploading' },
        { entity_count: 5 },
        { relationship_count: 5 },
        { dataset_hash: `0x${ctx.hex(32)}` },
      ]) {
        await rejected(
          a.client.from('worlds').update(patch).eq('id', w.worldId),
          `update ${JSON.stringify(patch)}`,
        );
      }
      await ok(a.client.from('worlds').delete().eq('id', w.worldId), 'delete world');
    },
  },
  {
    id: 'import.world_starts_uploading',
    area: 'worlds',
    description:
      'A world cannot be inserted already complete (policy requires import_status uploading)',
    requirements: ['R-14.3 AC1'],
    run: async (ctx) => {
      await rejected(
        ctx.a.client.from('worlds').insert({
          id: ctx.uuid(),
          name: 'ac born complete',
          source_label: 'ac',
          is_synthetic: true,
          import_status: 'complete',
          dataset_hash: `0x${ctx.hex(32)}`,
        }),
        'insert complete world',
      );
    },
  },
];

const triggerCases: AccessCase[] = [
  {
    id: 'trigger.revision_bump',
    area: 'worlds',
    description: 'worlds and scenarios revision increases by one on every update (bump_revision)',
    requirements: ['R-14.3', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await one(a, 'worlds', { id: a.seed.worldId }, 'world');
      await ok(
        a.client.from('worlds').update({ name: 'ac renamed' }).eq('id', a.seed.worldId),
        'rename world',
      );
      const w2 = await one(a, 'worlds', { id: a.seed.worldId }, 'world after');
      check(
        Number(w2.revision) === Number(w.revision) + 1,
        'worlds.revision did not increase by one',
      );
      const id = ctx.uuid();
      await ok(
        a.client.from('scenarios').insert({ id, world_id: a.seed.worldId, name: 's1' }),
        'insert scenario',
      );
      await ok(a.client.from('scenarios').update({ name: 's2' }).eq('id', id), 'update scenario 1');
      await ok(a.client.from('scenarios').update({ name: 's3' }).eq('id', id), 'update scenario 2');
      const s = await one(a, 'scenarios', { id }, 'scenario');
      check(s.revision === 3, 'scenarios.revision is not 3 after two updates');
    },
  },
  {
    id: 'trigger.world_completion_no_bump',
    area: 'worlds',
    description:
      'Completing an upload leaves revision at 1; the next update of the complete world bumps it to 2',
    requirements: ['R-14.3', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await createOpenWorld(ctx, a.client, 'ac completion');
      const started = await one(a, 'worlds', { id: w.worldId }, 'world uploading');
      check(
        started.import_status === 'uploading' && started.revision === 1,
        'world did not start as uploading at revision 1',
      );
      await ok(completeWorld(ctx, a.client, w.worldId, 2, 0), 'complete');
      const done = await one(a, 'worlds', { id: w.worldId }, 'world complete');
      check(done.import_status === 'complete', 'import_status is not complete');
      check(done.revision === 1, 'completion bumped the revision');
      await ok(
        a.client.from('worlds').update({ name: 'ac completion renamed' }).eq('id', w.worldId),
        'rename complete world',
      );
      const renamed = await one(a, 'worlds', { id: w.worldId }, 'world renamed');
      check(renamed.revision === 2, 'a metadata update of a complete world did not bump to 2');
      await ok(a.client.from('worlds').delete().eq('id', w.worldId), 'delete world');
    },
  },
  {
    id: 'trigger.layout_versioning',
    area: 'world_layouts',
    description:
      'Updating positions keeps one previous version (previous_positions, previous_revision) and bumps revision',
    requirements: ['R-14.3', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const key = { world_id: a.seed.worldId };
      const start = await one(a, 'world_layouts', key, 'layout');
      await ok(
        a.client
          .from('world_layouts')
          .update({ positions: { e1: { x: 9, y: 9 } } })
          .match(key),
        'update 1',
      );
      const v2 = await one(a, 'world_layouts', key, 'layout v2');
      check(Number(v2.revision) === Number(start.revision) + 1, 'revision did not increase');
      check(v2.previous_revision === start.revision, 'previous_revision is not the old revision');
      check(
        JSON.stringify(v2.previous_positions) === JSON.stringify(start.positions),
        'previous_positions is not the old positions',
      );
      await ok(
        a.client
          .from('world_layouts')
          .update({ positions: { e1: { x: 5, y: 5 } } })
          .match(key),
        'update 2',
      );
      const v3 = await one(a, 'world_layouts', key, 'layout v3');
      check(
        JSON.stringify(v3.previous_positions) === JSON.stringify(v2.positions),
        'only one previous version must be kept: previous_positions is not the version before',
      );
      await rejected(
        a.client
          .from('world_layouts')
          .update({ previous_positions: {}, previous_revision: 1 })
          .match(key),
        'client sets previous_positions',
      );
    },
  },
  {
    id: 'trigger.anchor_tx_guard',
    area: 'anchor_transactions',
    description:
      'A transaction row moves once from pending to a final receipt, and a final row cannot change (anchor_tx_guard). Changing tx_hash is refused by the column grant, so the "only receipt columns" branch of the trigger is not reachable here and is SQL-verified only (catalog_checks.sql query 10)',
    requirements: ['R-14.3 AC3', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const mk = async (): Promise<string> => {
        const id = ctx.uuid();
        await ok(
          a.client.from('anchor_transactions').insert({
            id,
            event_id: a.seed.eventId,
            contract_address: `0x${ctx.hex(20)}`,
            submitter_address: `0x${ctx.hex(20)}`,
            tx_hash: `0x${ctx.hex(32)}`,
          }),
          'insert transaction',
        );
        return id;
      };
      const t1 = await mk();
      await rejected(
        a.client.from('anchor_transactions').update({ receipt: 'pending' }).eq('id', t1),
        'pending to pending',
      );
      await ok(
        a.client
          .from('anchor_transactions')
          .update({ receipt: 'success', block_number: 5, confirmed_at: new Date().toISOString() })
          .eq('id', t1),
        'pending to success',
      );
      await rejected(
        a.client.from('anchor_transactions').update({ receipt: 'dropped' }).eq('id', t1),
        'update after a final receipt',
      );
      const t2 = await mk();
      await rejected(
        a.client.from('anchor_transactions').update({ receipt: 'bogus' }).eq('id', t2),
        'receipt outside the allowed set',
      );
      await rejected(
        a.client
          .from('anchor_transactions')
          .update({ tx_hash: `0x${ctx.hex(32)}` })
          .eq('id', t2),
        'change tx_hash (column grant)',
      );
    },
  },
  {
    id: 'anchor_tx.restored_flag',
    area: 'anchor_transactions',
    description:
      'A restore can insert a transaction with restored = true, but only as pending: the insert policy still refuses any final receipt, even with restored = true. restored is not in the UPDATE grant, so it cannot be changed afterwards',
    requirements: ['R-18.3', 'R-18.4', 'R-14.3 AC3'],
    run: async (ctx) => {
      const a = ctx.a;
      const row = (extra: Record<string, unknown>): Record<string, unknown> => ({
        id: ctx.uuid(),
        event_id: a.seed.eventId,
        contract_address: `0x${ctx.hex(20)}`,
        submitter_address: `0x${ctx.hex(20)}`,
        tx_hash: `0x${ctx.hex(32)}`,
        ...extra,
      });
      const restored = row({ restored: true, receipt: 'pending' });
      await ok(a.client.from('anchor_transactions').insert(restored), 'insert restored pending');
      const stored = await one(a, 'anchor_transactions', { id: restored.id }, 'restored row');
      check(
        stored.restored === true && stored.receipt === 'pending',
        'restored row must be stored as pending',
      );
      await rejected(
        a.client.from('anchor_transactions').insert(
          row({
            restored: true,
            receipt: 'success',
            block_number: 5,
            confirmed_at: new Date().toISOString(),
          }),
        ),
        'insert restored with a confirmed receipt',
      );
      const plain = row({});
      await ok(a.client.from('anchor_transactions').insert(plain), 'insert without restored');
      const def = await one(a, 'anchor_transactions', { id: plain.id }, 'default row');
      check(def.restored === false, 'restored must default to false');
      await rejected(
        a.client.from('anchor_transactions').update({ restored: true }).eq('id', plain.id),
        'change restored (column grant)',
      );
    },
  },
  {
    id: 'verification.restored_flag',
    area: 'verification_checks',
    description:
      "A restore can insert a verification check with restored = true and it reads back true; a plain insert reads back false. User B can neither read it nor insert one under A's event. restored cannot be updated: verification_checks has no UPDATE grant, so the refusal is permission denied (42501), not a check failure. The table stays insert-only",
    requirements: ['R-18.3', 'R-18.4', 'R-8.7'],
    run: async (ctx) => {
      const a = ctx.a;
      const row = (extra: Record<string, unknown>): Record<string, unknown> => ({
        id: ctx.uuid(),
        event_id: a.seed.eventId,
        contract_address: `0x${ctx.hex(20)}`,
        submitter_address: `0x${ctx.hex(20)}`,
        block_number: 1,
        result: 'match',
        ...extra,
      });
      const restored = row({ restored: true });
      await ok(a.client.from('verification_checks').insert(restored), 'insert restored check');
      const stored = await one(a, 'verification_checks', { id: restored.id }, 'restored check');
      check(stored.restored === true, 'a restored check must read back restored = true');
      const plain = row({});
      await ok(a.client.from('verification_checks').insert(plain), 'insert plain check');
      const def = await one(a, 'verification_checks', { id: plain.id }, 'plain check');
      check(def.restored === false, 'restored must default to false');

      check(
        (await count(
          ctx.b,
          'verification_checks',
          { id: restored.id },
          'B reads restored check',
        )) === 0,
        "B can read A's restored check",
      );
      await rejected(
        ctx.b.client
          .from('verification_checks')
          .insert({ ...row({ restored: true }), user_id: ctx.b.id }),
        "B inserts a restored check under A's event",
      );
      await rejected(
        ctx.b.client
          .from('verification_checks')
          .insert({ ...row({ restored: true }), user_id: a.id }),
        'B inserts a restored check as A',
      );

      for (const [what, patch] of [
        ['restored true to false', { restored: false }],
        ['restored false to true', { restored: true }],
        ['another column', { result: 'mismatch' }],
      ] as const) {
        const target = what === 'restored true to false' ? restored.id : plain.id;
        const res = await a.client
          .from('verification_checks')
          .update(patch)
          .eq('id', target)
          .select();
        check(
          res.error?.code === '42501',
          `update (${what}) must be refused with permission denied (42501), got ${res.error?.code ?? 'no error'}`,
        );
      }
      const after = await one(a, 'verification_checks', { id: restored.id }, 'restored after');
      check(after.restored === true && after.result === 'match', 'the restored check changed');
    },
  },
  {
    id: 'trigger.file_state_guard',
    area: 'source_files',
    description:
      'source_files and world_backups: upload_state moves only from reserved to uploaded (file_state_guard). Changing world_id or world_name is refused by the column grant, so the "only upload_state" and "world_id can only be cleared" branches are not reachable through the API and are SQL-verified only. The world_id-cleared branch runs through setnull.world_delete',
    requirements: ['R-14.3 AC3', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const sid = ctx.uuid();
      await ok(
        a.client.from('source_files').insert({
          id: sid,
          world_id: a.seed.worldId,
          role: 'edge_list',
          original_name: 'x.csv',
          size_bytes: 1,
          sha256: ctx.hex(32),
          storage_path: `${a.id}/${a.seed.worldId}/${sid}.csv`,
        }),
        'reserve source row',
      );
      await rejected(
        a.client.from('source_files').update({ upload_state: 'bogus' }).eq('id', sid),
        'bogus state',
      );
      await rejected(
        a.client.from('source_files').update({ world_id: a.seed.openWorldId }).eq('id', sid),
        'move world (column grant)',
      );
      await ok(
        a.client.from('source_files').update({ upload_state: 'uploaded' }).eq('id', sid),
        'reserved to uploaded',
      );
      await rejected(
        a.client.from('source_files').update({ upload_state: 'reserved' }).eq('id', sid),
        'uploaded to reserved',
      );

      const bid = ctx.uuid();
      await ok(
        a.client.from('world_backups').insert({
          id: bid,
          world_id: a.seed.worldId,
          world_name: 'x',
          size_bytes: 1,
          sha256: ctx.hex(32),
          storage_path: `${a.id}/${bid}.dataworld.json`,
        }),
        'reserve backup row',
      );
      await ok(
        a.client.from('world_backups').update({ upload_state: 'uploaded' }).eq('id', bid),
        'backup reserved to uploaded',
      );
      await rejected(
        a.client.from('world_backups').update({ upload_state: 'reserved' }).eq('id', bid),
        'backup back to reserved',
      );
      await rejected(
        a.client.from('world_backups').update({ world_name: 'y' }).eq('id', bid),
        'backup rename (column grant)',
      );
    },
  },
];

const lifecycleCases: AccessCase[] = [
  {
    id: 'cascade.world_delete',
    area: 'worlds',
    description:
      'Deleting a world deletes its entities, relationships, layout, scenarios, results, reports and source file rows',
    requirements: ['R-14.1 AC8', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await createOpenWorld(ctx, a.client, 'ac cascade');
      const wf = { world_id: w.worldId };
      await ok(
        a.client.from('relationships').insert({
          world_id: w.worldId,
          key: 'r1',
          source_key: w.keys[0],
          destination_key: w.keys[1],
          type: 't',
          type_label: 'T',
        }),
        'relationship',
      );
      await ok(completeWorld(ctx, a.client, w.worldId, 2, 1), 'complete');
      await ok(a.client.from('world_layouts').insert({ world_id: w.worldId }), 'layout');
      const sid = ctx.uuid();
      const rid = ctx.uuid();
      await ok(
        a.client.from('scenarios').insert({ id: sid, world_id: w.worldId, name: 'ac' }),
        'scenario',
      );
      await ok(
        a.client.from('scenario_results').insert({
          id: rid,
          scenario_id: sid,
          world_id: w.worldId,
          dataset_hash: `0x${ctx.hex(32)}`,
          result: {},
        }),
        'result',
      );
      await ok(
        a.client
          .from('impact_reports')
          .insert({ id: ctx.uuid(), scenario_result_id: rid, world_id: w.worldId, report: {} }),
        'report',
      );
      await reserveAndUploadSource(ctx, a, w.worldId);
      for (const t of [
        'entities',
        'relationships',
        'world_layouts',
        'scenarios',
        'scenario_results',
        'impact_reports',
        'source_files',
      ]) {
        check(
          (await count(a, t, wf, `count ${t}`)) > 0,
          `${t} has no row before the delete (setup)`,
        );
      }
      await ok(a.client.from('worlds').delete().eq('id', w.worldId), 'delete world');
      for (const t of [
        'entities',
        'relationships',
        'world_layouts',
        'scenarios',
        'scenario_results',
        'impact_reports',
        'source_files',
      ]) {
        check(
          (await count(a, t, wf, `count ${t}`)) === 0,
          `${t} rows remain after the world was deleted`,
        );
      }
    },
  },
  {
    id: 'setnull.world_delete',
    area: 'provenance_events',
    description:
      'Deleting a world sets world_id to null on provenance_events and world_backups, keeps the rows and their user_id',
    requirements: ['R-14.1 AC8', 'R-14.3', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const w = await createOpenWorld(ctx, a.client, 'ac setnull');
      await ok(completeWorld(ctx, a.client, w.worldId, 2, 0), 'complete');
      const eid = ctx.uuid();
      await ok(
        a.client.from('provenance_events').insert({
          id: eid,
          world_id: w.worldId,
          event_type: 'dataset_snapshot',
          canonical_json: '{}',
          salt: `0x${ctx.hex(32)}`,
          event_hash: `0x${ctx.hex(32)}`,
        }),
        'event',
      );
      const txId = ctx.uuid();
      await ok(
        a.client.from('anchor_transactions').insert({
          id: txId,
          event_id: eid,
          contract_address: `0x${ctx.hex(20)}`,
          submitter_address: `0x${ctx.hex(20)}`,
          tx_hash: `0x${ctx.hex(32)}`,
        }),
        'transaction',
      );
      const backup = await reserveAndUploadBackup(ctx, a, w.worldId);
      await ok(a.client.from('worlds').delete().eq('id', w.worldId), 'delete world');
      const ev = await one(a, 'provenance_events', { id: eid }, 'event after');
      check(
        ev.world_id === null && ev.user_id === a.id,
        'event must stay with world_id null and the same user_id',
      );
      const bk = await one(a, 'world_backups', { id: backup.id }, 'backup after');
      check(
        bk.world_id === null && bk.user_id === a.id,
        'backup must stay with world_id null and the same user_id',
      );
      check(
        (await count(a, 'anchor_transactions', { id: txId }, 'transaction after')) === 1,
        'transaction row was removed',
      );
    },
  },
  {
    id: 'nocount.no_per_user_caps',
    area: 'worlds',
    description:
      'No per-user caps: one user can hold 20 worlds, 120 scenarios, 150 events and 600 entities (behavioural check)',
    requirements: ['R-14.5 AC1', 'R-19.1 AC2'],
    run: async (ctx) => {
      const a = ctx.a;
      const worldIds = Array.from({ length: 20 }, () => ctx.uuid());
      await ok(
        a.client
          .from('worlds')
          .insert(
            worldIds.map((id) => ({ id, name: 'ac cap', source_label: 'ac', is_synthetic: true })),
          ),
        '20 worlds',
      );
      await ok(
        a.client.from('scenarios').insert(
          Array.from({ length: 120 }, (_, i) => ({
            id: ctx.uuid(),
            world_id: worldIds[0],
            name: `ac cap ${String(i)}`,
          })),
        ),
        '120 scenarios',
      );
      const eventIds = Array.from({ length: 150 }, () => ctx.uuid());
      await ok(
        a.client.from('provenance_events').insert(
          eventIds.map((id) => ({
            id,
            event_type: 'dataset_snapshot',
            canonical_json: '{}',
            salt: `0x${ctx.hex(32)}`,
            event_hash: `0x${ctx.hex(32)}`,
          })),
        ),
        '150 events',
      );
      await ok(
        a.client.from('entities').insert(
          Array.from({ length: 600 }, (_, i) => ({
            world_id: worldIds[1],
            key: `k${String(i)}`,
            type: 't',
            type_label: 'T',
            name: 'ac cap',
          })),
        ),
        '600 entities',
      );
      const seen = await rows(a.client.from('worlds').select('id'), 'list worlds');
      check(seen.length >= 20, 'fewer worlds are visible than were inserted');
      await ok(a.client.from('provenance_events').delete().in('id', eventIds), 'remove events');
      await ok(a.client.from('worlds').delete().in('id', worldIds), 'remove worlds');
    },
  },
];

async function signedInClient(ctx: CaseContext, who: Actor) {
  return ctx.signIn(who);
}

const sessionCases: AccessCase[] = [
  {
    id: 'session.sign_out_invalidates',
    area: 'auth',
    description:
      'After sign-out the client is denied like a key-only request and its refresh token is revoked',
    requirements: ['R-13.3 AC2', 'R-13.2 AC7'],
    run: async (ctx) => {
      const c = await signedInClient(ctx, ctx.a);
      const session = await c.auth.getSession();
      const refresh = session.data.session?.refresh_token;
      check(typeof refresh === 'string' && refresh.length > 0, 'no refresh token after sign-in');
      const before = await rows(c.from('worlds').select('id'), 'list before sign-out');
      check(before.length > 0, 'signed-in client sees no worlds');
      const out = await c.auth.signOut({ scope: 'local' });
      check(out.error === null, 'sign-out failed');
      const after = await c.from('worlds').select('id');
      check(
        after.error !== null || (Array.isArray(after.data) && after.data.length === 0),
        'a signed-out client can still read worlds',
      );
      const reuse = await ctx.newClient().auth.refreshSession({ refresh_token: refresh ?? '' });
      check(reuse.error !== null, 'the refresh token still works after sign-out');
      const still = await rows(ctx.a.client.from('worlds').select('id'), 'A first session');
      check(still.length > 0, 'local sign-out ended the other session of the same user');
    },
  },
  {
    id: 'session.user_switch_isolation',
    area: 'auth',
    description:
      'Signing in as B on the client that held A shows only B rows, never A rows (R-13.3 AC5, server side)',
    requirements: ['R-13.3 AC5', 'R-13.2 AC4'],
    run: async (ctx) => {
      const c = await signedInClient(ctx, ctx.a);
      const asA = await rows(c.from('worlds').select('id'), 'list as A');
      check(
        asA.some((r) => r.id === ctx.a.seed.worldId),
        "A's world is not listed for A",
      );
      await c.auth.signOut({ scope: 'local' });
      const login = await c.auth.signInWithPassword({
        email: ctx.b.email,
        password: ctx.b.password,
      });
      check(login.error === null, 'sign-in as B failed');
      const asB = await rows(c.from('worlds').select('id'), 'list as B');
      check(
        asB.some((r) => r.id === ctx.b.seed.worldId),
        "B's world is not listed for B",
      );
      check(
        !asB.some((r) => r.id === ctx.a.seed.worldId || r.id === ctx.a.seed.openWorldId),
        "A's worlds are visible after switching to B",
      );
      await c.auth.signOut({ scope: 'local' });
    },
  },
];

export function behaviourCases(): AccessCase[] {
  return [...importCases, ...triggerCases, ...lifecycleCases, ...sessionCases];
}
