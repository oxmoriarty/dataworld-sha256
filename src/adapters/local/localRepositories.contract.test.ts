// idb needs the IDB constructors as globals. Each test still injects its own IDBFactory.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { makeEvent, makeWorld, runRepositoryContracts } from '../../testing/repository-contract';
import { createSessionStore, sessionActions } from '../../state/session';
import { createLocalRepositories } from './localRepositories';
import { openUserDatabase } from './openUserDatabase';

async function open(factory = new IDBFactory(), now?: () => number) {
  const db = await openUserDatabase('user-1', {
    session: createSessionStore(sessionActions.authenticated('user-1')),
    factory: () => factory,
    ...(now ? { now } : {}),
  });
  if (db.kind !== 'indexeddb') throw new Error('expected a persistent database');
  return db;
}

runRepositoryContracts('local IndexedDB', async () => (await open()).repositories);

describe('local IndexedDB specifics', () => {
  it('lists the records that pass the hash check and flags a doctored one', async () => {
    const { db, repositories } = await open();
    await repositories.worlds.createWorld(makeWorld());
    await repositories.provenance.appendEvent(makeEvent('1'));
    await repositories.provenance.appendEvent(makeEvent('2'));
    const raw = (await db.get('events', 'event-1')) as Record<string, unknown>;
    await db.put('events', { ...raw, canonicalJson: '{"n":"doctored"}' });
    const listed = await repositories.provenance.listEvents();
    expect(listed.ok && listed.value.events.map((e) => e.id)).toEqual(['event-2']);
    expect(listed.ok && listed.value.failed).toEqual([{ id: 'event-1', reason: 'hash_mismatch' }]);
    const got = await repositories.provenance.getEvent('event-1');
    expect(!got.ok && got.error).toMatchObject({ kind: 'integrity', id: 'event-1' });
  });

  it('checks the event hash with the injected Keccak-256 and stores nothing on a mismatch', async () => {
    const { db } = await open();
    const repositories = createLocalRepositories(db, { keccak256: () => `0x${'00'.repeat(32)}` });
    await repositories.worlds.createWorld(makeWorld());
    const r = await repositories.provenance.appendEvent(makeEvent('1'));
    expect(!r.ok && r.error).toMatchObject({ kind: 'validation' });
    expect(await db.count('events')).toBe(0);
  });

  it('persists across a close and reopen of the same database', async () => {
    const factory = new IDBFactory();
    const first = await open(factory);
    await first.repositories.worlds.createWorld(makeWorld());
    await first.repositories.layouts.applyLayout('world-1', { a: [1, 2] }, 0);
    await first.repositories.provenance.appendEvent(makeEvent('1'));
    first.close();
    const second = await open(factory);
    const got = await second.repositories.worlds.getWorld('world-1');
    expect(got.ok && got.value.entities).toHaveLength(3);
    const layout = await second.repositories.layouts.getLayout('world-1');
    expect(layout.ok && layout.value.positions).toEqual({ a: [1, 2] });
    const events = await second.repositories.provenance.listEvents();
    expect(events.ok && events.value.events).toHaveLength(1);
  });

  it('marks locally written records as dirty drafts without leaking the fields', async () => {
    const { db, repositories } = await open();
    const created = await repositories.worlds.createWorld(makeWorld());
    expect(created.ok && Object.keys(created.value)).not.toContain('dirty');
    const raw = (await db.get('worlds', 'world-1')) as Record<string, unknown>;
    expect(raw).toMatchObject({ dirty: true, location: 'draft', revision: 1 });
  });

  it('uses the injected clock for createdAt', async () => {
    const { repositories } = await open(new IDBFactory(), () => 42);
    const w = await repositories.worlds.createWorld(makeWorld());
    expect(w.ok && w.value.createdAt).toBe(42);
  });

  it('preserves null-prototype attribute maps', async () => {
    const { repositories } = await open();
    const created = await repositories.worlds.createWorld(makeWorld());
    if (!created.ok) throw new Error('create failed');
    const attributes = created.value.entities[0]?.attributes;
    expect(attributes && Object.getPrototypeOf(attributes)).toBeNull();
  });

  it('returns unavailable when storage fails, such as a closed database', async () => {
    const database = await open();
    database.close();
    const r = await database.repositories.worlds.listWorlds();
    expect(!r.ok && r.error.kind).toBe('unavailable');
  });
});
