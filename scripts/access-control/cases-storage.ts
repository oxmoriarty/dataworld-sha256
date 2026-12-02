/**
 * Storage cases for both buckets (R-19.1 AC1 and AC2, R-15.2, R-15.5 AC8): key-only denial,
 * cross-user isolation, the reserve-then-upload flow and two-user reconciliation.
 */
import { check, noRows, ok, rejected, rows } from './assert.ts';
import { csvBlob, jsonBlob, CSV_TYPE, JSON_TYPE } from './seed.ts';
import { BUCKETS } from './tables.ts';
import type { AccessCase, Actor, CaseContext } from './types.ts';

type Bucket = (typeof BUCKETS)[number];

const TYPE: Record<Bucket, string> = { 'source-csv': CSV_TYPE, backups: JSON_TYPE };

function blobFor(bucket: Bucket): Blob {
  return bucket === 'source-csv' ? csvBlob() : jsonBlob();
}

function seedPath(actor: Actor, bucket: Bucket): string {
  return bucket === 'source-csv' ? actor.seed.sourcePath : actor.seed.backupPath;
}

/** A fresh path in the actor's own folder that satisfies the CHECK of the matching table. */
function freshPath(ctx: CaseContext, actor: Actor, bucket: Bucket): { id: string; path: string } {
  const id = ctx.uuid();
  return {
    id,
    path:
      bucket === 'source-csv'
        ? `${actor.id}/${actor.seed.worldId}/${id}.csv`
        : `${actor.id}/${id}.dataworld.json`,
  };
}

/** Inserts the reserved metadata row for a fresh path and records the object. */
async function reserve(
  ctx: CaseContext,
  actor: Actor,
  bucket: Bucket,
): Promise<{ id: string; path: string; table: string }> {
  const { id, path } = freshPath(ctx, actor, bucket);
  ctx.recordObject(bucket, path);
  if (bucket === 'source-csv') {
    await ok(
      actor.client.from('source_files').insert({
        id,
        world_id: actor.seed.worldId,
        role: 'entities',
        original_name: 'ac.csv',
        size_bytes: 8,
        sha256: ctx.hex(32),
        storage_path: path,
      }),
      'reserve source file',
    );
    return { id, path, table: 'source_files' };
  }
  await ok(
    actor.client.from('world_backups').insert({
      id,
      world_id: actor.seed.worldId,
      world_name: 'ac backup',
      size_bytes: 11,
      sha256: ctx.hex(32),
      storage_path: path,
    }),
    'reserve backup',
  );
  return { id, path, table: 'world_backups' };
}

async function downloadText(actor: Actor, bucket: Bucket, path: string): Promise<string> {
  const res = await actor.client.storage.from(bucket).download(path);
  if (res.error) throw new Error(`download ${bucket}/${path}: ${res.error.message}`);
  return res.data.text();
}

function anonCase(bucket: Bucket): AccessCase {
  return {
    id: `anon.storage.${bucket}.denied`,
    area: bucket,
    description: `Publishable key only: list, download, signed URL, upload and remove on ${bucket} are denied`,
    requirements: ['R-19.1 AC1', 'R-19.1 AC2', 'R-15.2', 'R-13.2 AC7'],
    run: async (ctx) => {
      const store = ctx.anon.storage.from(bucket);
      const path = seedPath(ctx.a, bucket);
      await noRows(store.list(ctx.a.id), `anon list ${bucket}`);
      await rejected(store.download(path), `anon download ${bucket}`);
      await rejected(store.createSignedUrl(path, 60), `anon signed URL ${bucket}`);
      await rejected(
        store.upload(freshPath(ctx, ctx.a, bucket).path, blobFor(bucket), {
          contentType: TYPE[bucket],
        }),
        `anon upload ${bucket}`,
      );
      await noRows(store.remove([path]), `anon remove ${bucket}`);
      const own = await downloadText(ctx.a, bucket, path);
      check(own.length > 0, `${bucket} object was damaged by anon requests`);
    },
  };
}

function crossCase(bucket: Bucket): AccessCase {
  return {
    id: `cross.storage.${bucket}.isolation`,
    area: bucket,
    description: `User B cannot list, download, sign, upload into or remove user A's objects in ${bucket}`,
    requirements: ['R-19.1 AC2', 'R-15.2', 'R-13.4 AC2'],
    run: async (ctx) => {
      const path = seedPath(ctx.a, bucket);
      const b = ctx.b.client.storage.from(bucket);
      await noRows(b.list(ctx.a.id), `B list A's folder in ${bucket}`);
      const root = await rows(b.list(''), `B list root of ${bucket}`);
      check(
        root.every((e) => e.name !== ctx.a.id),
        `B sees A's folder in the ${bucket} root listing`,
      );
      await rejected(b.download(path), `B download A's ${bucket} object`);
      await rejected(b.createSignedUrl(path, 60), `B signed URL for A's ${bucket} object`);
      await noRows(b.remove([path]), `B remove A's ${bucket} object`);

      // A holds a reserved row. B still cannot upload into A's folder.
      const reserved = await reserve(ctx, ctx.a, bucket);
      await rejected(
        b.upload(reserved.path, blobFor(bucket), { contentType: TYPE[bucket] }),
        `B upload to A's reserved ${bucket} path`,
      );
      await rejected(
        b.upload(reserved.path, blobFor(bucket), { contentType: TYPE[bucket], upsert: true }),
        `B upsert to A's reserved ${bucket} path`,
      );
      const intact = await downloadText(ctx.a, bucket, path);
      check(intact.length > 0, `A's ${bucket} object is gone after B's attempts`);
    },
  };
}

function reserveCase(bucket: Bucket): AccessCase {
  return {
    id: `storage.${bucket}.reserve_then_upload`,
    area: bucket,
    description: `${bucket}: upload needs a reserved row, no overwrite or upsert, no foreign folder, own delete works`,
    requirements: ['R-19.1 AC2', 'R-15.1', 'R-15.2', 'R-15.5'],
    run: async (ctx) => {
      const a = ctx.a;
      const store = a.client.storage.from(bucket);
      const opts = { contentType: TYPE[bucket] };

      // 1. No reserved row: refused.
      const orphan = freshPath(ctx, a, bucket);
      ctx.recordObject(bucket, orphan.path);
      await rejected(
        store.upload(orphan.path, blobFor(bucket), opts),
        'upload without a reserved row',
      );

      // 2. Foreign folder: refused even though A is signed in.
      const foreign = freshPath(ctx, ctx.b, bucket);
      ctx.recordObject(bucket, foreign.path);
      await rejected(store.upload(foreign.path, blobFor(bucket), opts), "upload into B's folder");

      // 3. Reserved row: accepted. A second upload is refused before and after the row says uploaded.
      const r = await reserve(ctx, a, bucket);
      await ok(store.upload(r.path, blobFor(bucket), opts), 'upload with a reserved row');
      await rejected(store.upload(r.path, blobFor(bucket), opts), 'second upload while reserved');
      await ok(
        a.client.from(r.table).update({ upload_state: 'uploaded' }).eq('id', r.id),
        'mark uploaded',
      );
      await rejected(store.upload(r.path, blobFor(bucket), opts), 'overwrite after uploaded');
      await rejected(
        store.upload(r.path, blobFor(bucket), { ...opts, upsert: true }),
        'upsert after uploaded',
      );
      const text = await downloadText(a, bucket, r.path);
      check(text === (await blobFor(bucket).text()), 'object content changed');

      // 4. A reserved row for the other bucket does not open this bucket.
      const other: Bucket = bucket === 'backups' ? 'source-csv' : 'backups';
      const otherRow = await reserve(ctx, a, other);
      await rejected(
        store.upload(otherRow.path, blobFor(bucket), opts),
        `upload to ${bucket} with a row for ${other}`,
      );

      // 5. Own delete works.
      const removed = await ok(store.remove([r.path]), 'delete own object');
      check(Array.isArray(removed) && removed.length === 1, 'own object was not deleted');
      await rejected(store.download(r.path), 'download after delete');
    },
  };
}

const reconcileCase: AccessCase = {
  id: 'reconcile.two_user.backups',
  area: 'backups',
  description:
    "A's reconciliation lists and removes only A's orphan objects. B's objects are never listed, touched or deleted",
  requirements: ['R-15.5 AC8', 'R-19.1 AC2'],
  run: async (ctx) => {
    const a = ctx.a;
    const store = a.client.storage.from('backups');

    // An orphan object (row deleted after upload) and a stale reservation (row without object).
    const orphan = await reserve(ctx, a, 'backups');
    await ok(store.upload(orphan.path, jsonBlob(), { contentType: JSON_TYPE }), 'upload orphan');
    await ok(a.client.from('world_backups').delete().eq('id', orphan.id), 'delete orphan row');
    const stale = await reserve(ctx, a, 'backups');

    const listed = await rows(store.list(a.id), "A lists A's backups folder");
    const names = listed.map((e) => String(e.name));
    const bName = ctx.b.seed.backupPath.split('/')[1] ?? '';
    check(!names.includes(bName), "A's listing contains one of B's object names");

    const dbRows = await rows(a.client.from('world_backups').select('id, storage_path'), 'A rows');
    check(
      dbRows.every((r) => String(r.storage_path).startsWith(`${a.id}/`)),
      "A's world_backups listing contains a row that is not A's",
    );
    const known = new Set(dbRows.map((r) => String(r.storage_path).split('/')[1]));
    const orphans = names.filter((n) => !known.has(n));
    check(orphans.includes(orphan.path.split('/')[1] ?? ''), 'the orphan object was not detected');

    // A removes only its own orphans.
    const removed = await ok(store.remove(orphans.map((n) => `${a.id}/${n}`)), 'remove orphans');
    check(
      Array.isArray(removed) && removed.length === orphans.length,
      'orphans were not all removed',
    );
    await ok(
      a.client.from('world_backups').delete().eq('id', stale.id),
      'delete stale reservation',
    );

    // A cannot see or remove B's objects, and B's object is untouched.
    await noRows(store.list(ctx.b.id), "A lists B's folder");
    await noRows(store.remove([ctx.b.seed.backupPath]), "A removes B's object");
    const bText = await downloadText(ctx.b, 'backups', ctx.b.seed.backupPath);
    check(bText.length > 0, "B's backup object is damaged");
    const aText = await downloadText(a, 'backups', a.seed.backupPath);
    check(aText.length > 0, "A's recorded backup object was removed by reconciliation");
  },
};

export function storageCases(): AccessCase[] {
  const out: AccessCase[] = [];
  for (const bucket of BUCKETS) {
    out.push(anonCase(bucket), crossCase(bucket), reserveCase(bucket));
  }
  out.push(reconcileCase);
  return out;
}
