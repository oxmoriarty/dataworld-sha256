/**
 * Seeds one test user with a row in every table and one object in each bucket, using only that
 * user's own session (no secret key). Used by the live run only.
 */
import { ok } from './assert.ts';
import type { Actor, CaseContext, Client, Seed } from './types.ts';

export const CSV_TYPE = 'text/csv';
export const JSON_TYPE = 'application/json';

export function csvBlob(): Blob {
  return new Blob(['a,b\n1,2\n'], { type: CSV_TYPE });
}

export function jsonBlob(): Blob {
  return new Blob(['{"ac":true}'], { type: JSON_TYPE });
}

/** Reserve a source file row, upload the object, then mark it uploaded (R-15.5). */
export async function reserveAndUploadSource(
  ctx: CaseContext,
  actor: Actor,
  worldId: string,
): Promise<{ id: string; path: string }> {
  const id = ctx.uuid();
  const path = `${actor.id}/${worldId}/${id}.csv`;
  await ok(
    actor.client.from('source_files').insert({
      id,
      world_id: worldId,
      role: 'entities',
      original_name: 'ac.csv',
      size_bytes: 8,
      sha256: ctx.hex(32),
      storage_path: path,
    }),
    'reserve source file',
  );
  ctx.recordObject('source-csv', path);
  await ok(
    actor.client.storage.from('source-csv').upload(path, csvBlob(), { contentType: CSV_TYPE }),
    'upload source file',
  );
  await ok(
    actor.client.from('source_files').update({ upload_state: 'uploaded' }).eq('id', id),
    'mark source file uploaded',
  );
  return { id, path };
}

export async function reserveAndUploadBackup(
  ctx: CaseContext,
  actor: Actor,
  worldId: string | null,
): Promise<{ id: string; path: string }> {
  const id = ctx.uuid();
  const path = `${actor.id}/${id}.dataworld.json`;
  await ok(
    actor.client.from('world_backups').insert({
      id,
      world_id: worldId,
      world_name: 'ac backup',
      size_bytes: 11,
      sha256: ctx.hex(32),
      storage_path: path,
    }),
    'reserve backup',
  );
  ctx.recordObject('backups', path);
  await ok(
    actor.client.storage.from('backups').upload(path, jsonBlob(), { contentType: JSON_TYPE }),
    'upload backup',
  );
  await ok(
    actor.client.from('world_backups').update({ upload_state: 'uploaded' }).eq('id', id),
    'mark backup uploaded',
  );
  return { id, path };
}

/** Creates an uploading world with two entities. Returns the entity keys. */
export async function createOpenWorld(
  ctx: CaseContext,
  client: Client,
  name: string,
): Promise<{ worldId: string; keys: [string, string] }> {
  const worldId = ctx.uuid();
  await ok(
    client.from('worlds').insert({ id: worldId, name, source_label: 'ac', is_synthetic: true }),
    `insert world ${name}`,
  );
  const keys: [string, string] = ['e1', 'e2'];
  await ok(
    client.from('entities').insert(
      keys.map((key) => ({
        world_id: worldId,
        key,
        type: 't',
        type_label: 'T',
        name: `entity ${key}`,
      })),
    ),
    `insert entities for ${name}`,
  );
  return { worldId, keys };
}

export function completeWorld(
  ctx: CaseContext,
  client: Client,
  worldId: string,
  entities: number,
  relationships: number,
): PromiseLike<{ data: unknown; error: { message: string } | null }> {
  return client
    .from('worlds')
    .update({
      import_status: 'complete',
      entity_count: entities,
      relationship_count: relationships,
      dataset_hash: `0x${ctx.hex(32)}`,
    })
    .eq('id', worldId);
}

export async function seedActor(ctx: CaseContext, actor: Actor): Promise<Seed> {
  const c = actor.client;
  const main = await createOpenWorld(ctx, c, 'ac main');
  const relationshipKey = 'r1';
  await ok(
    c.from('relationships').insert({
      world_id: main.worldId,
      key: relationshipKey,
      source_key: main.keys[0],
      destination_key: main.keys[1],
      type: 't',
      type_label: 'T',
    }),
    'insert relationship',
  );
  await ok(completeWorld(ctx, c, main.worldId, 2, 1), 'complete world');
  await ok(
    c.from('world_layouts').insert({ world_id: main.worldId, positions: { e1: { x: 1, y: 2 } } }),
    'insert layout',
  );
  const open = await createOpenWorld(ctx, c, 'ac open');

  const scenarioId = ctx.uuid();
  const resultId = ctx.uuid();
  const reportId = ctx.uuid();
  await ok(
    c.from('scenarios').insert({ id: scenarioId, world_id: main.worldId, name: 'ac scenario' }),
    'insert scenario',
  );
  await ok(
    c.from('scenario_results').insert({
      id: resultId,
      scenario_id: scenarioId,
      world_id: main.worldId,
      dataset_hash: `0x${ctx.hex(32)}`,
      result: {},
    }),
    'insert scenario result',
  );
  await ok(
    c.from('impact_reports').insert({
      id: reportId,
      scenario_result_id: resultId,
      world_id: main.worldId,
      report: {},
    }),
    'insert impact report',
  );

  const eventId = ctx.uuid();
  const txId = ctx.uuid();
  const checkId = ctx.uuid();
  await ok(
    c.from('provenance_events').insert({
      id: eventId,
      world_id: main.worldId,
      event_type: 'dataset_snapshot',
      canonical_json: '{}',
      salt: `0x${ctx.hex(32)}`,
      event_hash: `0x${ctx.hex(32)}`,
    }),
    'insert provenance event',
  );
  await ok(
    c.from('anchor_transactions').insert({
      id: txId,
      event_id: eventId,
      contract_address: `0x${ctx.hex(20)}`,
      submitter_address: `0x${ctx.hex(20)}`,
      tx_hash: `0x${ctx.hex(32)}`,
    }),
    'insert anchor transaction',
  );
  await ok(
    c.from('verification_checks').insert({
      id: checkId,
      event_id: eventId,
      contract_address: `0x${ctx.hex(20)}`,
      submitter_address: `0x${ctx.hex(20)}`,
      block_number: 1,
      result: 'match',
    }),
    'insert verification check',
  );

  const source = await reserveAndUploadSource(ctx, actor, main.worldId);
  const backup = await reserveAndUploadBackup(ctx, actor, main.worldId);

  return {
    worldId: main.worldId,
    entityKeys: main.keys,
    relationshipKey,
    openWorldId: open.worldId,
    scenarioId,
    resultId,
    reportId,
    eventId,
    txId,
    checkId,
    sourceFileId: source.id,
    sourcePath: source.path,
    backupId: backup.id,
    backupPath: backup.path,
  };
}
