import { describe, expect, it } from 'vitest';
import { referenceKeccak256 } from '../../testing/referenceKeccak';
import { makeEvent, makeWorld, runRepositoryContracts } from '../../testing/repository-contract';
import { createInMemoryRepositories } from './memoryRepositories';

runRepositoryContracts('in-memory', () => createInMemoryRepositories());

describe('in-memory specifics', () => {
  it('lists the records that pass the hash check and flags the ones that fail', async () => {
    // A Keccak-256 that stops matching after both events were stored stands in for a damaged record.
    let damaged: string | null = null;
    const { worlds, provenance } = createInMemoryRepositories({
      keccak256: (bytes) =>
        damaged !== null && new TextDecoder().decode(bytes) === damaged
          ? `0x${'00'.repeat(32)}`
          : referenceKeccak256(bytes),
    });
    await worlds.createWorld(makeWorld());
    await provenance.appendEvent(makeEvent('1'));
    await provenance.appendEvent(makeEvent('2'));
    damaged = makeEvent('1').canonicalJson;
    const listed = await provenance.listEvents();
    expect(listed.ok && listed.value.events.map((e) => e.id)).toEqual(['event-2']);
    expect(listed.ok && listed.value.failed).toEqual([{ id: 'event-1', reason: 'hash_mismatch' }]);
    const got = await provenance.getEvent('event-1');
    expect(!got.ok && got.error).toMatchObject({ kind: 'integrity', id: 'event-1' });
  });

  it('checks the event hash with the injected Keccak-256', async () => {
    const { worlds, provenance } = createInMemoryRepositories({
      keccak256: () => `0x${'00'.repeat(32)}`,
    });
    await worlds.createWorld(makeWorld());
    const r = await provenance.appendEvent(makeEvent('1'));
    expect(!r.ok && r.error).toMatchObject({ kind: 'validation' });
  });

  it('uses the injected clock for createdAt', async () => {
    let t = 100;
    const { worlds, provenance } = createInMemoryRepositories({ now: () => t++ });
    const w = await worlds.createWorld(makeWorld());
    const e = await provenance.appendEvent(makeEvent('1'));
    expect(w.ok && w.value.createdAt).toBe(100);
    expect(e.ok && e.value.createdAt).toBe(101);
  });

  it('keeps no state shared between instances', async () => {
    const a = createInMemoryRepositories();
    const b = createInMemoryRepositories();
    await a.worlds.createWorld(makeWorld());
    const list = await b.worlds.listWorlds();
    expect(list.ok && list.value).toEqual([]);
  });

  it('freezes returned values and ignores later input mutation', async () => {
    const { worlds } = createInMemoryRepositories();
    const input = makeWorld();
    const created = await worlds.createWorld(input);
    if (!created.ok) throw new Error('create failed');
    expect(Object.isFrozen(created.value)).toBe(true);
    expect(Object.isFrozen(created.value.entities[0]?.attributes)).toBe(true);
    expect(() => {
      (created.value as { name: string }).name = 'x';
    }).toThrow(TypeError);
    (input.entities[0] as { name: string }).name = 'changed';
    const again = await worlds.getWorld('world-1');
    expect(again.ok && again.value.entities[0]?.name).toBe('Alpha');
  });

  it('preserves null-prototype attribute maps', async () => {
    const { worlds } = createInMemoryRepositories();
    const created = await worlds.createWorld(makeWorld());
    if (!created.ok) throw new Error('create failed');
    const attributes = created.value.entities[0]?.attributes;
    expect(attributes && Object.getPrototypeOf(attributes)).toBeNull();
  });

  it('stores an own "__proto__" attribute key as data', async () => {
    const { worlds } = createInMemoryRepositories();
    const input = makeWorld();
    const first = input.entities[0];
    if (!first) throw new Error('fixture has no entity');
    const attributes = JSON.parse('{"__proto__":"x","region":"north"}') as Record<string, string>;
    const created = await worlds.createWorld({
      ...input,
      entities: [{ ...first, attributes }, ...input.entities.slice(1)],
    });
    expect(created.ok).toBe(true);
    const fetched = await worlds.getWorld(input.id);
    if (!fetched.ok) throw new Error('get failed');
    const got = fetched.value.entities[0]?.attributes ?? {};
    expect(Object.keys(got)).toContain('__proto__');
    expect(Object.getOwnPropertyDescriptor(got, '__proto__')?.value).toBe('x');
    expect(got.region).toBe('north');
  });

  it('is deterministic with an injected clock', async () => {
    const run = async () => {
      const { worlds } = createInMemoryRepositories({ now: () => 5 });
      return worlds.createWorld(makeWorld());
    };
    expect(await run()).toEqual(await run());
  });
});
