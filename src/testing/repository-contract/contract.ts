/**
 * Reusable repository contract suite. It registers vitest tests that use only the public
 * repository interfaces and Result values, so any adapter (in-memory, IndexedDB, a Supabase fake)
 * can run the same assertions. The factory must return a FRESH, isolated set for every call.
 */
import { describe, expect, it } from 'vitest';
import type { NewProvenanceEvent } from '../../core/model/types';
import type { AppError, Result } from '../../core/result';
import type { RepositorySet } from '../../services/repositories';
import {
  hash,
  eventHashOf,
  makeEvent,
  makeScenario,
  makeStoredReport,
  makeStoredResult,
  makeTransaction,
  makeVerification,
  makeWorld,
} from './fixtures';

export type RepositoryFactory = () => RepositorySet | Promise<RepositorySet>;

/**
 * Lets an adapter damage a stored record in place (the way corrupt storage would), so the shared
 * suite can check skip-and-flag on list loads (owner decision 16.11). `set` is a set returned by
 * the factory; `id` is the suite's readable id. An adapter that cannot hold a bad record leaves
 * the hook out, and the matching cases are not registered for it.
 */
export interface BadRecordHooks {
  /** Makes the stored scenario result unreadable (a `result` body without `format: 1`). */
  readonly damageResult?: (set: RepositorySet, id: string) => void | Promise<void>;
  /** Makes the stored report unreadable (a `report` body without `format: 1`). */
  readonly damageReport?: (set: RepositorySet, id: string) => void | Promise<void>;
  /** Makes the stored provenance event row undecodable (not a hash mismatch). */
  readonly damageEvent?: (set: RepositorySet, id: string) => void | Promise<void>;
}

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`Expected ok, got ${r.error.kind}`);
  return r.value;
}

function error<T>(r: Result<T>): AppError {
  if (r.ok) throw new Error('Expected an error result');
  return r.error;
}

function json<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Tries to mutate through a cast. It may throw (frozen) or succeed on a private copy. */
function tryMutate(target: unknown, key: string): void {
  try {
    (target as Record<string, unknown>)[key] = 'mutated';
  } catch {
    // Frozen values throw in strict mode. Either outcome is allowed.
  }
}

export function runWorldRepositoryContract(name: string, create: RepositoryFactory): void {
  describe(`${name} WorldRepository contract`, () => {
    it('creates and gets a world with server-assigned fields', async () => {
      const { worlds } = await create();
      const created = value(await worlds.createWorld(makeWorld()));
      expect(created.revision).toBe(1);
      expect(typeof created.createdAt).toBe('number');
      expect(value(await worlds.getWorld('world-1'))).toEqual(created);
      expect(created.entities).toHaveLength(3);
    });

    it('lists summaries in creation order with counts', async () => {
      const { worlds } = await create();
      value(await worlds.createWorld(makeWorld({ id: 'w-b', name: 'B' })));
      value(await worlds.createWorld(makeWorld({ id: 'w-a', name: 'A' })));
      const list = value(await worlds.listWorlds());
      expect(list.map((w) => w.id)).toEqual(['w-b', 'w-a']);
      expect(list[0]).toMatchObject({ entityCount: 3, relationshipCount: 2 });
      expect('entities' in (list[0] ?? {})).toBe(false);
    });

    it('returns an empty list when there are no worlds', async () => {
      const { worlds } = await create();
      expect(value(await worlds.listWorlds())).toEqual([]);
    });

    it('rejects a duplicate id with conflict already_exists', async () => {
      const { worlds } = await create();
      value(await worlds.createWorld(makeWorld()));
      expect(error(await worlds.createWorld(makeWorld({ name: 'Other' })))).toMatchObject({
        kind: 'conflict',
        resource: 'world',
        reason: 'already_exists',
      });
    });

    it('returns not_found for a missing world', async () => {
      const { worlds } = await create();
      expect(error(await worlds.getWorld('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'world',
      });
      expect(error(await worlds.deleteWorld('nope')).kind).toBe('not_found');
      expect(error(await worlds.updateWorldMetadata('nope', { name: 'x' }, 1)).kind).toBe(
        'not_found',
      );
    });

    it('rejects invalid worlds with validation issues that do not echo values', async () => {
      const { worlds } = await create();
      const secret = 'SECRET-VALUE-123';
      const bad = makeWorld({ name: '', sourceLabel: secret.repeat(0) });
      const e = error(await worlds.createWorld(bad));
      expect(e.kind).toBe('validation');
      if (e.kind === 'validation') expect(e.issues.some((i) => i.field === 'name')).toBe(true);
      const badRel = makeWorld({
        relationships: [
          { key: 'r', type: 't', typeLabel: 'T', source: 'a', destination: secret, attributes: {} },
        ],
      });
      const e2 = error(await worlds.createWorld(badRel));
      expect(JSON.stringify(e2)).not.toContain(secret);
      expect(error(await worlds.createWorld(makeWorld({ schemaVersion: 2 as never }))).kind).toBe(
        'validation',
      );
      expect(value(await worlds.listWorlds())).toEqual([]);
    });

    it('updates metadata and increments revision', async () => {
      const { worlds } = await create();
      value(await worlds.createWorld(makeWorld()));
      const updated = value(await worlds.updateWorldMetadata('world-1', { name: 'Renamed' }, 1));
      expect(updated).toMatchObject({ name: 'Renamed', revision: 2 });
      const cleared = value(await worlds.updateWorldMetadata('world-1', { description: null }, 2));
      expect(cleared.revision).toBe(3);
      expect(cleared.description).toBeUndefined();
      const world = value(await worlds.getWorld('world-1'));
      expect(world).toMatchObject({ name: 'Renamed', revision: 3 });
      expect(world.entities).toHaveLength(3);
    });

    it('rejects a stale revision and an empty patch without changing data', async () => {
      const { worlds } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await worlds.updateWorldMetadata('world-1', { name: 'Two' }, 1));
      expect(
        error(await worlds.updateWorldMetadata('world-1', { name: 'Stale' }, 1)),
      ).toMatchObject({
        kind: 'conflict',
        reason: 'revision_mismatch',
      });
      expect(error(await worlds.updateWorldMetadata('world-1', {}, 2)).kind).toBe('validation');
      expect(
        error(await worlds.updateWorldMetadata('world-1', { name: 'x'.repeat(121) }, 2)).kind,
      ).toBe('validation');
      expect(value(await worlds.getWorld('world-1'))).toMatchObject({ name: 'Two', revision: 2 });
    });

    it('deletes a world', async () => {
      const { worlds } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await worlds.deleteWorld('world-1'));
      expect(error(await worlds.getWorld('world-1')).kind).toBe('not_found');
      expect(value(await worlds.listWorlds())).toEqual([]);
    });

    it('isolates separately created sets', async () => {
      const one = await create();
      const two = await create();
      value(await one.worlds.createWorld(makeWorld()));
      expect(value(await two.worlds.listWorlds())).toEqual([]);
      expect(error(await two.worlds.getWorld('world-1')).kind).toBe('not_found');
    });

    it('does not let callers change stored data through returned values or inputs', async () => {
      const { worlds } = await create();
      const input = makeWorld();
      const created = value(await worlds.createWorld(input));
      tryMutate(created, 'name');
      tryMutate(created.entities[0], 'name');
      tryMutate(created.entities, '0');
      (input as { name: string }).name = 'Changed after create';
      const again = value(await worlds.getWorld('world-1'));
      expect(again.name).toBe('Test world');
      expect(again.entities[0]?.name).toBe('Alpha');
      expect(again.entities).toHaveLength(3);
    });

    it('returns plain JSON-serializable data', async () => {
      const { worlds } = await create();
      const created = value(await worlds.createWorld(makeWorld()));
      expect(json(created)).toEqual(created);
      const list = value(await worlds.listWorlds());
      expect(json(list)).toEqual(list);
    });

    it('is deterministic for the same operations', async () => {
      const run = async () => {
        const { worlds } = await create();
        const results = [
          await worlds.createWorld(makeWorld()),
          await worlds.createWorld(makeWorld()),
          await worlds.updateWorldMetadata('world-1', { name: 'N' }, 1),
          await worlds.updateWorldMetadata('world-1', { name: 'M' }, 1),
          await worlds.getWorld('missing'),
        ];
        return results.map((r) =>
          r.ok ? { ok: true, revision: (r.value as { revision?: number }).revision } : r,
        );
      };
      expect(await run()).toEqual(await run());
    });
  });
}

export function runScenarioRepositoryContract(name: string, create: RepositoryFactory): void {
  describe(`${name} ScenarioRepository contract`, () => {
    it('creates, gets and lists scenarios per world', async () => {
      const { worlds, scenarios } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await worlds.createWorld(makeWorld({ id: 'world-2' })));
      const created = value(await scenarios.createScenario(makeScenario()));
      value(await scenarios.createScenario(makeScenario({ id: 'scenario-2', worldId: 'world-2' })));
      value(await scenarios.createScenario(makeScenario({ id: 'scenario-3' })));
      expect(created.revision).toBe(1);
      expect(value(await scenarios.getScenario('scenario-1'))).toEqual(created);
      const list = value(await scenarios.listScenarios('world-1'));
      expect(list.map((s) => s.id)).toEqual(['scenario-1', 'scenario-3']);
      expect(json(list)).toEqual(list);
    });

    it('returns not_found for a missing world or scenario', async () => {
      const { scenarios } = await create();
      expect(error(await scenarios.createScenario(makeScenario()))).toMatchObject({
        kind: 'not_found',
        resource: 'world',
      });
      expect(error(await scenarios.listScenarios('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'world',
      });
      expect(error(await scenarios.getScenario('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'scenario',
      });
      expect(error(await scenarios.deleteScenario('nope')).kind).toBe('not_found');
      expect(error(await scenarios.updateScenario('nope', { name: 'x' }, 1)).kind).toBe(
        'not_found',
      );
    });

    it('rejects an unknown entity key, an invalid change and a duplicate id', async () => {
      const { worlds, scenarios } = await create();
      value(await worlds.createWorld(makeWorld()));
      const unknown = makeScenario({
        changes: [{ kind: 'set_state', entityKey: 'zzz', state: 'offline' }],
      });
      expect(error(await scenarios.createScenario(unknown)).kind).toBe('validation');
      const invalid = makeScenario({
        changes: [{ kind: 'set_state', entityKey: 'a', state: 'online' as never }],
      });
      expect(error(await scenarios.createScenario(invalid)).kind).toBe('validation');
      expect(error(await scenarios.createScenario(makeScenario({ name: '' }))).kind).toBe(
        'validation',
      );
      value(await scenarios.createScenario(makeScenario()));
      expect(error(await scenarios.createScenario(makeScenario()))).toMatchObject({
        kind: 'conflict',
        reason: 'already_exists',
      });
      expect(value(await scenarios.listScenarios('world-1'))).toHaveLength(1);
    });

    it('updates with revision checks', async () => {
      const { worlds, scenarios } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await scenarios.createScenario(makeScenario()));
      const updated = value(await scenarios.updateScenario('scenario-1', { name: 'Renamed' }, 1));
      expect(updated).toMatchObject({ name: 'Renamed', revision: 2 });
      expect(updated.changes).toHaveLength(1);
      expect(
        error(await scenarios.updateScenario('scenario-1', { name: 'Stale' }, 1)),
      ).toMatchObject({
        kind: 'conflict',
        reason: 'revision_mismatch',
      });
      expect(error(await scenarios.updateScenario('scenario-1', {}, 2)).kind).toBe('validation');
      expect(
        error(
          await scenarios.updateScenario(
            'scenario-1',
            { changes: [{ kind: 'set_state', entityKey: 'zzz', state: 'offline' }] },
            2,
          ),
        ).kind,
      ).toBe('validation');
      expect(value(await scenarios.getScenario('scenario-1'))).toMatchObject({
        name: 'Renamed',
        revision: 2,
      });
    });

    it('deletes a scenario and cascades when its world is deleted', async () => {
      const { worlds, scenarios } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await scenarios.createScenario(makeScenario()));
      value(await scenarios.createScenario(makeScenario({ id: 'scenario-2' })));
      value(await scenarios.deleteScenario('scenario-2'));
      expect(error(await scenarios.getScenario('scenario-2')).kind).toBe('not_found');
      value(await worlds.deleteWorld('world-1'));
      expect(error(await scenarios.getScenario('scenario-1')).kind).toBe('not_found');
      expect(error(await scenarios.listScenarios('world-1')).kind).toBe('not_found');
    });

    it('does not let callers change stored scenarios', async () => {
      const { worlds, scenarios } = await create();
      value(await worlds.createWorld(makeWorld()));
      const input = makeScenario();
      const created = value(await scenarios.createScenario(input));
      tryMutate(created, 'name');
      tryMutate(created.changes[0], 'entityKey');
      (input as { name: string }).name = 'Changed';
      expect(value(await scenarios.getScenario('scenario-1'))).toMatchObject({
        name: 'Alpha offline',
        changes: [{ entityKey: 'a' }],
      });
    });
  });
}

export function runProvenanceRepositoryContract(
  name: string,
  create: RepositoryFactory,
  hooks: BadRecordHooks = {},
): void {
  describe(`${name} ProvenanceRepository contract`, () => {
    const { damageEvent } = hooks;
    if (damageEvent) {
      it('skips and flags an event row that cannot be decoded, and keeps the others', async () => {
        const set = await create();
        value(await set.worlds.createWorld(makeWorld()));
        value(await set.provenance.appendEvent(makeEvent('1')));
        value(await set.provenance.appendEvent(makeEvent('2')));
        await damageEvent(set, 'event-1');
        const listed = value(await set.provenance.listEvents());
        expect(listed.events.map((e) => e.id)).toEqual(['event-2']);
        expect(listed.failed).toEqual([{ id: 'event-1', reason: 'invalid_record' }]);
        expect(value(await set.provenance.getEvent('event-2')).id).toBe('event-2');
      });
    }

    it('appends, gets and lists events in append order', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      const e1 = value(await provenance.appendEvent(makeEvent('1')));
      value(await provenance.appendEvent(makeEvent('2')));
      expect(e1).toMatchObject({ transactions: [], verifications: [] });
      expect(typeof e1.createdAt).toBe('number');
      expect(value(await provenance.getEvent('event-1'))).toEqual(e1);
      expect(value(await provenance.listEvents()).events.map((e) => e.id)).toEqual([
        'event-1',
        'event-2',
      ]);
      expect(value(await provenance.listEvents()).failed).toEqual([]);
      expect(json(e1)).toEqual(e1);
    });

    it('filters by worldId, including null', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await worlds.createWorld(makeWorld({ id: 'world-2' })));
      value(await provenance.appendEvent(makeEvent('1')));
      value(await provenance.appendEvent(makeEvent('2', { worldId: 'world-2' })));
      value(await provenance.appendEvent(makeEvent('3', { worldId: null })));
      const ids = async (f?: { worldId?: string | null }) =>
        value(await provenance.listEvents(f)).events.map((e) => e.id);
      expect(await ids({ worldId: 'world-1' })).toEqual(['event-1']);
      expect(await ids({ worldId: 'world-2' })).toEqual(['event-2']);
      expect(await ids({ worldId: null })).toEqual(['event-3']);
      expect(await ids({})).toHaveLength(3);
    });

    it('treats an identical append as idempotent and different content as integrity', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      const first = value(await provenance.appendEvent(makeEvent('1')));
      const again = value(await provenance.appendEvent(makeEvent('1')));
      expect(again).toEqual(first);
      expect(value(await provenance.listEvents()).events).toHaveLength(1);
      expect(
        error(
          await provenance.appendEvent(
            makeEvent('1', {
              canonicalJson: '{"changed":true}',
              eventHash: eventHashOf('{"changed":true}'),
            }),
          ),
        ),
      ).toMatchObject({ kind: 'integrity', resource: 'provenance_event' });
      expect(value(await provenance.getEvent('event-1'))).toEqual(first);
    });

    it('rejects an event whose hash is not keccak256 of its canonical JSON, and stores nothing', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      const wrong = makeEvent('1', { eventHash: eventHashOf('{"other":true}') });
      expect(error(await provenance.appendEvent(wrong))).toMatchObject({
        kind: 'validation',
        issues: [{ field: 'eventHash', issue: 'mismatch' }],
      });
      expect(error(await provenance.getEvent('event-1')).kind).toBe('not_found');
      expect(value(await provenance.listEvents()).events).toHaveLength(0);
    });

    it('rejects a different id with the same event hash', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await provenance.appendEvent(makeEvent('1')));
      expect(error(await provenance.appendEvent(makeEvent('2', sameContentAs('1'))))).toMatchObject(
        {
          kind: 'conflict',
          reason: 'already_exists',
        },
      );
    });

    it('rejects a missing world and invalid events', async () => {
      const { provenance } = await create();
      expect(error(await provenance.appendEvent(makeEvent('1')))).toMatchObject({
        kind: 'not_found',
        resource: 'world',
      });
      expect(
        error(
          await provenance.appendEvent(makeEvent('1', { worldId: null, salt: 'nothex' as never })),
        ).kind,
      ).toBe('validation');
      expect(
        error(await provenance.appendEvent(makeEvent('1', { worldId: null, eventHash: '0x12' })))
          .kind,
      ).toBe('validation');
      expect(
        error(await provenance.appendEvent(makeEvent('1', { worldId: null, canonicalJson: '' })))
          .kind,
      ).toBe('validation');
      expect(error(await provenance.getEvent('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'provenance_event',
      });
    });

    it('keeps events with worldId null when the world is deleted', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await provenance.appendEvent(makeEvent('1')));
      value(await provenance.addTransaction('event-1', makeTransaction('1')));
      value(await worlds.deleteWorld('world-1'));
      const event = value(await provenance.getEvent('event-1'));
      expect(event.worldId).toBeNull();
      expect(event.transactions).toHaveLength(1);
    });

    it('records transactions and verifications on an event', async () => {
      const { worlds, provenance } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await provenance.appendEvent(makeEvent('1')));
      const tx = value(await provenance.addTransaction('event-1', makeTransaction('1')));
      const check = value(await provenance.addVerification('event-1', makeVerification('1')));
      expect(tx.receipt).toBe('pending');
      const event = value(await provenance.getEvent('event-1'));
      expect(event.transactions).toEqual([tx]);
      expect(event.verifications).toEqual([check]);
      expect(json(event)).toEqual(event);
    });

    it('validates and guards transaction recording', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      value(await provenance.appendEvent(makeEvent('2', { worldId: null })));
      expect(error(await provenance.addTransaction('nope', makeTransaction('1')))).toMatchObject({
        kind: 'not_found',
        resource: 'provenance_event',
      });
      expect(
        error(
          await provenance.addTransaction('event-1', makeTransaction('1', { chainId: 1 as never })),
        ).kind,
      ).toBe('validation');
      expect(
        error(
          await provenance.addTransaction('event-1', makeTransaction('1', { contract: '0xABC' })),
        ).kind,
      ).toBe('validation');
      const tx = value(await provenance.addTransaction('event-1', makeTransaction('1')));
      expect(value(await provenance.addTransaction('event-1', makeTransaction('1')))).toEqual(tx);
      expect(
        error(await provenance.addTransaction('event-1', makeTransaction('1', { submittedAt: 5 })))
          .kind,
      ).toBe('integrity');
      expect(
        error(
          await provenance.addTransaction('event-2', makeTransaction('9', { txHash: hash('1') })),
        ),
      ).toMatchObject({ kind: 'conflict', reason: 'already_exists' });
      expect(value(await provenance.getEvent('event-1')).transactions).toHaveLength(1);
      expect(value(await provenance.getEvent('event-2')).transactions).toHaveLength(0);
    });

    it.each(['success', 'reverted', 'dropped'] as const)(
      'rejects a restored transaction with receipt %s and stores nothing',
      async (receipt) => {
        const { provenance } = await create();
        value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
        const rejected = error(
          await provenance.addTransaction(
            'event-1',
            makeTransaction('1', { receipt, blockNumber: '12', restored: true }),
          ),
        );
        expect(rejected.kind).toBe('validation');
        if (rejected.kind === 'validation') {
          expect(rejected.issues).toContainEqual({
            field: 'receipt',
            issue: 'restored_must_be_pending',
          });
        }
        expect(value(await provenance.getEvent('event-1')).transactions).toEqual([]);
        // Nothing was stored, so the same id and hash are still free for a pending restore.
        const stored = value(
          await provenance.addTransaction('event-1', makeTransaction('1', { restored: true })),
        );
        expect(stored).toMatchObject({ receipt: 'pending', restored: true });
      },
    );

    it('accepts a restored pending transaction, reads it back restored, and still settles it', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      const stored = value(
        await provenance.addTransaction('event-1', makeTransaction('1', { restored: true })),
      );
      expect(stored).toMatchObject({ receipt: 'pending', restored: true });
      expect(value(await provenance.getEvent('event-1')).transactions).toEqual([stored]);
      const settled = value(
        await provenance.updateTransactionReceipt('tx-1', {
          receipt: 'success',
          blockNumber: '12',
        }),
      );
      expect(settled).toMatchObject({ receipt: 'success', blockNumber: '12', restored: true });
    });

    it('guards verification recording', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      expect(error(await provenance.addVerification('nope', makeVerification('1'))).kind).toBe(
        'not_found',
      );
      expect(
        error(
          await provenance.addVerification(
            'event-1',
            makeVerification('1', { result: 'x' as never }),
          ),
        ).kind,
      ).toBe('validation');
      const check = value(await provenance.addVerification('event-1', makeVerification('1')));
      expect(value(await provenance.addVerification('event-1', makeVerification('1')))).toEqual(
        check,
      );
      expect(
        error(
          await provenance.addVerification(
            'event-1',
            makeVerification('1', { result: 'mismatch' }),
          ),
        ).kind,
      ).toBe('integrity');
      expect(value(await provenance.getEvent('event-1')).verifications).toHaveLength(1);
    });

    it('stores verification checks as fresh unless restored, and keeps restored immutable', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      const fresh = value(await provenance.addVerification('event-1', makeVerification('1')));
      expect(fresh.restored).toBe(false);
      const restored = value(
        await provenance.addVerification('event-1', makeVerification('2', { restored: true })),
      );
      expect(restored.restored).toBe(true);
      expect(
        error(
          await provenance.addVerification('event-1', makeVerification('2', { restored: false })),
        ).kind,
      ).toBe('integrity');
      expect(
        error(
          await provenance.addVerification('event-1', makeVerification('1', { restored: true })),
        ).kind,
      ).toBe('integrity');
      expect(
        error(
          await provenance.addVerification(
            'event-1',
            makeVerification('3', { restored: 'true' as never }),
          ),
        ).kind,
      ).toBe('validation');
      const stored = value(await provenance.getEvent('event-1')).verifications;
      expect(stored.map((c) => [c.id, c.restored])).toEqual([
        ['check-1', false],
        ['check-2', true],
      ]);
      expect(value(await provenance.addVerification('event-1', makeVerification('1')))).toEqual(
        fresh,
      );
    });

    it('moves receipts from pending to a terminal value only', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      value(await provenance.addTransaction('event-1', makeTransaction('1')));
      const done = value(
        await provenance.updateTransactionReceipt('tx-1', {
          receipt: 'success',
          blockNumber: '42',
        }),
      );
      expect(done).toMatchObject({
        receipt: 'success',
        blockNumber: '42',
        txHash: hash('1'),
        submittedAt: 1000,
      });
      expect(
        value(
          await provenance.updateTransactionReceipt('tx-1', {
            receipt: 'success',
            blockNumber: '42',
          }),
        ),
      ).toEqual(done);
      for (const update of [
        { receipt: 'reverted' as const, blockNumber: '42' },
        { receipt: 'success' as const, blockNumber: '43' },
        { receipt: 'success' as const },
        { receipt: 'dropped' as const },
      ]) {
        expect(error(await provenance.updateTransactionReceipt('tx-1', update))).toMatchObject({
          kind: 'conflict',
          reason: 'invalid_transition',
        });
      }
      expect(value(await provenance.getEvent('event-1')).transactions).toEqual([done]);
    });

    it('rejects invalid or unknown receipt updates', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      value(await provenance.addTransaction('event-1', makeTransaction('1')));
      expect(
        error(await provenance.updateTransactionReceipt('nope', { receipt: 'success' })),
      ).toMatchObject({
        kind: 'not_found',
        resource: 'anchor_transaction',
      });
      expect(
        error(await provenance.updateTransactionReceipt('tx-1', { receipt: 'pending' as never }))
          .kind,
      ).toBe('validation');
      expect(
        error(
          await provenance.updateTransactionReceipt('tx-1', {
            receipt: 'success',
            blockNumber: 'abc',
          }),
        ).kind,
      ).toBe('validation');
      expect(value(await provenance.getEvent('event-1')).transactions[0]?.receipt).toBe('pending');
    });

    it('deletes an event with its transactions and verifications', async () => {
      const { provenance } = await create();
      value(await provenance.appendEvent(makeEvent('1', { worldId: null })));
      value(await provenance.addTransaction('event-1', makeTransaction('1')));
      value(await provenance.addVerification('event-1', makeVerification('1')));
      value(await provenance.deleteEvent('event-1'));
      expect(error(await provenance.getEvent('event-1')).kind).toBe('not_found');
      expect(
        error(await provenance.updateTransactionReceipt('tx-1', { receipt: 'success' })).kind,
      ).toBe('not_found');
      expect(error(await provenance.deleteEvent('event-1')).kind).toBe('not_found');
      // The hash and transaction hash are free again.
      value(await provenance.appendEvent(makeEvent('2', { worldId: null, ...sameContentAs('1') })));
      const event = value(await provenance.appendEvent(makeEvent('3', { worldId: null })));
      value(await provenance.addTransaction(event.id, makeTransaction('1')));
    });

    it('has no way to update an event', async () => {
      const { provenance } = await create();
      for (const method of ['updateEvent', 'editEvent', 'setEventStatus', 'submitTransaction']) {
        expect(method in provenance).toBe(false);
      }
    });

    it('does not let callers change stored events', async () => {
      const { provenance } = await create();
      const input = makeEvent('1', { worldId: null });
      const event = value(await provenance.appendEvent(input));
      tryMutate(event, 'canonicalJson');
      tryMutate(event.transactions, 'length');
      (input as { canonicalJson: string }).canonicalJson = 'changed';
      expect(value(await provenance.getEvent('event-1'))).toMatchObject({
        canonicalJson: '{"n":"1"}',
      });
    });

    it('isolates separately created sets', async () => {
      const one = await create();
      const two = await create();
      value(await one.provenance.appendEvent(makeEvent('1', { worldId: null })));
      expect(value(await two.provenance.listEvents()).events).toEqual([]);
      value(await two.provenance.appendEvent(makeEvent('1', { worldId: null })));
    });
  });
}

export function runLayoutRepositoryContract(name: string, create: RepositoryFactory): void {
  describe(`${name} LayoutRepository contract`, () => {
    it('returns an empty revision 0 layout when none was stored', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      expect(value(await layouts.getLayout('world-1'))).toEqual({
        worldId: 'world-1',
        positions: {},
        revision: 0,
      });
    });

    it('returns not_found for a missing world', async () => {
      const { layouts } = await create();
      expect(error(await layouts.getLayout('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'world',
      });
      expect(error(await layouts.applyLayout('nope', {}, 0)).kind).toBe('not_found');
      expect(error(await layouts.resetLayout('nope', 0)).kind).toBe('not_found');
    });

    it('merges moves into the stored positions and bumps the revision', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      const first = value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      expect(first).toEqual({ worldId: 'world-1', positions: { a: [1, 2] }, revision: 1 });
      const second = value(await layouts.applyLayout('world-1', { b: [3, 4], a: [5, 6] }, 1));
      expect(second.positions).toEqual({ a: [5, 6], b: [3, 4] });
      expect(second.revision).toBe(2);
      expect(second.previous).toEqual({ positions: { a: [1, 2] }, revision: 1 });
      expect(value(await layouts.getLayout('world-1'))).toEqual(second);
    });

    it('rejects a stale revision with conflict revision_mismatch', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      expect(error(await layouts.applyLayout('world-1', { b: [1, 1] }, 0))).toMatchObject({
        kind: 'conflict',
        resource: 'layout',
        reason: 'revision_mismatch',
      });
      expect(error(await layouts.resetLayout('world-1', 0))).toMatchObject({
        kind: 'conflict',
        reason: 'revision_mismatch',
      });
      expect(value(await layouts.getLayout('world-1')).positions).toEqual({ a: [1, 2] });
    });

    it('validates moves', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      const bad = [
        { a: [1] },
        { a: [1, Number.NaN] },
        { a: [Number.POSITIVE_INFINITY, 1] },
        { a: ['1', 2] },
        { 'not-an-entity': [1, 2] },
      ];
      for (const moves of bad) {
        expect(error(await layouts.applyLayout('world-1', moves as never, 0)).kind).toBe(
          'validation',
        );
      }
      expect(error(await layouts.applyLayout('world-1', null as never, 0)).kind).toBe('validation');
      expect(value(await layouts.getLayout('world-1')).revision).toBe(0);
    });

    it('reset stores empty positions, bumps the revision and keeps the previous layout', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      const reset = value(await layouts.resetLayout('world-1', 1));
      expect(reset.positions).toEqual({});
      expect(reset.revision).toBe(2);
      expect(reset.previous).toEqual({ positions: { a: [1, 2] }, revision: 1 });
      expect(value(await layouts.applyLayout('world-1', { c: [0, 0] }, 2)).positions).toEqual({
        c: [0, 0],
      });
    });

    it('deletes the layout with its world', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      value(await worlds.deleteWorld('world-1'));
      expect(error(await layouts.getLayout('world-1')).kind).toBe('not_found');
      value(await worlds.createWorld(makeWorld()));
      expect(value(await layouts.getLayout('world-1'))).toMatchObject({
        positions: {},
        revision: 0,
      });
    });

    it('isolates worlds and sets, and does not let callers change stored layouts', async () => {
      const one = await create();
      const two = await create();
      value(await one.worlds.createWorld(makeWorld()));
      value(await one.worlds.createWorld(makeWorld({ id: 'world-2' })));
      value(await two.worlds.createWorld(makeWorld()));
      const input: Record<string, [number, number]> = { a: [1, 2] };
      const stored = value(await one.layouts.applyLayout('world-1', input, 0));
      input.a = [9, 9];
      tryMutate(stored, 'revision');
      tryMutate(stored.positions, 'a');
      expect(value(await one.layouts.getLayout('world-1')).positions).toEqual({ a: [1, 2] });
      expect(value(await one.layouts.getLayout('world-2')).revision).toBe(0);
      expect(value(await two.layouts.getLayout('world-1')).revision).toBe(0);
    });

    it('restores the previous layout as a new revision and keeps the replaced one as previous', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      value(await layouts.applyLayout('world-1', { a: [5, 6], b: [7, 8] }, 1));
      const restored = value(await layouts.restorePreviousLayout('world-1', 2));
      expect(restored.positions).toEqual({ a: [1, 2] });
      expect(restored.revision).toBe(3);
      expect(restored.previous).toEqual({
        positions: { a: [5, 6], b: [7, 8] },
        revision: 2,
      });
      // A second restore undoes the first. Only one step is kept.
      const again = value(await layouts.restorePreviousLayout('world-1', 3));
      expect(again.positions).toEqual({ a: [5, 6], b: [7, 8] });
      expect(again.revision).toBe(4);
      expect(value(await layouts.getLayout('world-1'))).toEqual(again);
    });

    it('restores the layout that a reset replaced', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      value(await layouts.resetLayout('world-1', 1));
      expect(value(await layouts.restorePreviousLayout('world-1', 2)).positions).toEqual({
        a: [1, 2],
      });
    });

    it('refuses to restore when there is nothing previous, the revision is stale, or the world is missing', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      expect(error(await layouts.restorePreviousLayout('world-1', 0))).toMatchObject({
        kind: 'conflict',
        resource: 'layout',
        reason: 'invalid_transition',
      });
      value(await layouts.applyLayout('world-1', { a: [1, 2] }, 0));
      expect(error(await layouts.restorePreviousLayout('world-1', 1))).toMatchObject({
        kind: 'conflict',
        reason: 'invalid_transition',
      });
      value(await layouts.applyLayout('world-1', { b: [1, 1] }, 1));
      expect(error(await layouts.restorePreviousLayout('world-1', 1))).toMatchObject({
        kind: 'conflict',
        reason: 'revision_mismatch',
      });
      expect(error(await layouts.restorePreviousLayout('nope', 0)).kind).toBe('not_found');
      expect(value(await layouts.getLayout('world-1')).revision).toBe(2);
    });

    it('keeps both moves when two clients move different nodes from the same base', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 1] }, 0));
      // Both clients last saw revision 1. Client one saves first.
      value(await layouts.applyLayout('world-1', { b: [2, 2] }, 1));
      expect(error(await layouts.applyLayout('world-1', { c: [3, 3] }, 1)).kind).toBe('conflict');
      // Client two rebases onto the current revision. Its move is applied on top of the stored layout.
      const current = value(await layouts.getLayout('world-1'));
      const saved = value(await layouts.applyLayout('world-1', { c: [3, 3] }, current.revision));
      expect(saved.positions).toEqual({ a: [1, 1], b: [2, 2], c: [3, 3] });
    });

    it('lets the write accepted later win for a node moved by two clients', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1, 1] }, 0));
      value(await layouts.applyLayout('world-1', { a: [2, 2] }, 1));
      const current = value(await layouts.getLayout('world-1'));
      const saved = value(await layouts.applyLayout('world-1', { a: [3, 3] }, current.revision));
      expect(saved.positions).toEqual({ a: [3, 3] });
      expect(saved.previous?.positions).toEqual({ a: [2, 2] });
    });

    it('returns JSON-serializable values', async () => {
      const { worlds, layouts } = await create();
      value(await worlds.createWorld(makeWorld()));
      value(await layouts.applyLayout('world-1', { a: [1.5, -2] }, 0));
      const got = value(await layouts.getLayout('world-1'));
      expect(json(got)).toEqual(got);
    });
  });
}

async function withScenario(create: RepositoryFactory) {
  const set = await create();
  value(await set.worlds.createWorld(makeWorld()));
  value(await set.scenarios.createScenario(makeScenario()));
  return set;
}

export function runResultRepositoryContract(
  name: string,
  create: RepositoryFactory,
  hooks: BadRecordHooks = {},
): void {
  describe(`${name} ScenarioResultRepository contract`, () => {
    const { damageResult } = hooks;
    if (damageResult) {
      it('skips and flags a stored result that cannot be read, and keeps the others', async () => {
        const set = await withScenario(create);
        for (const [id, computedAt] of [
          ['result-1', 1000],
          ['result-2', 2000],
          ['result-3', 3000],
        ] as const) {
          value(await set.results.saveResult(makeStoredResult({ id, computedAt })));
        }
        await damageResult(set, 'result-2');
        const listed = value(await set.results.listResults('scenario-1'));
        expect(listed.results.map((r) => r.id)).toEqual(['result-1', 'result-3']);
        expect(listed.failed).toEqual([{ id: 'result-2', reason: 'invalid_record' }]);
        expect(JSON.stringify(listed)).not.toContain('"format":9');
      });
    }

    it('saves, gets and lists results of a scenario oldest first', async () => {
      const { results, scenarios } = await withScenario(create);
      value(await scenarios.createScenario(makeScenario({ id: 'scenario-2' })));
      const newer = makeStoredResult({ id: 'result-2', computedAt: 9000 });
      const older = makeStoredResult({ id: 'result-1', computedAt: 1000 });
      const other = makeStoredResult({ id: 'result-3', scenarioId: 'scenario-2' });
      expect(value(await results.saveResult(newer))).toEqual(newer);
      value(await results.saveResult(older));
      value(await results.saveResult(other));
      expect(value(await results.getResult('result-2'))).toEqual(newer);
      const list = value(await results.listResults('scenario-1')).results;
      expect(list.map((r) => r.id)).toEqual(['result-1', 'result-2']);
      expect(json(list)).toEqual(list);
      expect(value(await results.listResults('scenario-2')).results.map((r) => r.id)).toEqual([
        'result-3',
      ]);
    });

    it('is idempotent for equal content and reports different content as integrity', async () => {
      const { results } = await withScenario(create);
      const first = value(await results.saveResult(makeStoredResult()));
      expect(value(await results.saveResult(makeStoredResult()))).toEqual(first);
      expect(
        error(await results.saveResult(makeStoredResult({ result: { format: 1, other: true } }))),
      ).toMatchObject({ kind: 'integrity', resource: 'scenario_result' });
      expect(error(await results.saveResult(makeStoredResult({ computedAt: 5001 }))).kind).toBe(
        'integrity',
      );
      expect(value(await results.getResult('result-1'))).toEqual(first);
      expect(value(await results.listResults('scenario-1')).results).toHaveLength(1);
    });

    it('returns not_found for a missing scenario, a scenario of another world and a missing result', async () => {
      const { results, worlds } = await withScenario(create);
      expect(
        error(await results.saveResult(makeStoredResult({ scenarioId: 'nope' }))),
      ).toMatchObject({ kind: 'not_found', resource: 'scenario' });
      value(await worlds.createWorld(makeWorld({ id: 'world-2' })));
      expect(
        error(await results.saveResult(makeStoredResult({ worldId: 'world-2' }))),
      ).toMatchObject({ kind: 'not_found', resource: 'scenario' });
      expect(error(await results.getResult('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'scenario_result',
      });
      expect(error(await results.listResults('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'scenario',
      });
    });

    it('validates the record, the format and the size without echoing values', async () => {
      const { results } = await withScenario(create);
      const secret = 'SECRET-VALUE-456';
      const bad = [
        makeStoredResult({ result: { format: 2, secret } }),
        makeStoredResult({ result: [] as never }),
        makeStoredResult({ result: { secret } }),
        makeStoredResult({ datasetHash: secret as never }),
        makeStoredResult({ computedAt: -1 }),
        makeStoredResult({ result: { format: 1, big: 'x'.repeat(1048576) } }),
      ];
      for (const record of bad) {
        const e = error(await results.saveResult(record));
        expect(e.kind).toBe('validation');
        expect(JSON.stringify(e)).not.toContain(secret);
      }
      expect(value(await results.listResults('scenario-1'))).toEqual({ results: [], failed: [] });
    });

    it('removes results and their reports with the scenario or the world', async () => {
      const { results, reports, scenarios, worlds } = await withScenario(create);
      value(await results.saveResult(makeStoredResult()));
      value(await reports.saveReport(makeStoredReport()));
      value(await scenarios.deleteScenario('scenario-1'));
      expect(error(await results.getResult('result-1')).kind).toBe('not_found');
      expect(error(await reports.getReport('report-1')).kind).toBe('not_found');
      value(await scenarios.createScenario(makeScenario()));
      value(await results.saveResult(makeStoredResult()));
      value(await reports.saveReport(makeStoredReport()));
      value(await worlds.deleteWorld('world-1'));
      expect(error(await results.getResult('result-1')).kind).toBe('not_found');
      expect(error(await reports.getReport('report-1')).kind).toBe('not_found');
    });

    it('does not let callers change stored results', async () => {
      const { results } = await withScenario(create);
      const input = makeStoredResult();
      const stored = value(await results.saveResult(input));
      tryMutate(stored, 'computedAt');
      tryMutate(stored.result, 'format');
      (input.result as { note: string }).note = 'changed';
      expect(value(await results.getResult('result-1'))).toEqual(makeStoredResult());
    });
  });
}

export function runReportRepositoryContract(
  name: string,
  create: RepositoryFactory,
  hooks: BadRecordHooks = {},
): void {
  describe(`${name} ReportRepository contract`, () => {
    const { damageReport } = hooks;
    if (damageReport) {
      it('skips and flags a stored report that cannot be read, and keeps the others', async () => {
        const set = await withScenario(create);
        value(await set.results.saveResult(makeStoredResult()));
        for (const [id, createdAt] of [
          ['report-1', 1000],
          ['report-2', 2000],
          ['report-3', 3000],
        ] as const) {
          value(await set.reports.saveReport(makeStoredReport({ id, createdAt })));
        }
        await damageReport(set, 'report-2');
        const listed = value(await set.reports.listReports('world-1'));
        expect(listed.reports.map((r) => r.id)).toEqual(['report-1', 'report-3']);
        expect(listed.failed).toEqual([{ id: 'report-2', reason: 'invalid_record' }]);
        expect(JSON.stringify(listed)).not.toContain('"format":9');
      });
    }

    it('saves, gets and lists reports of a world oldest first', async () => {
      const { results, reports, worlds } = await withScenario(create);
      value(await results.saveResult(makeStoredResult()));
      const second = makeStoredReport({ id: 'report-2', createdAt: 9000 });
      const first = makeStoredReport();
      expect(value(await reports.saveReport(second))).toEqual(second);
      value(await reports.saveReport(first));
      expect(value(await reports.getReport('report-1'))).toEqual(first);
      const list = value(await reports.listReports('world-1')).reports;
      expect(list.map((r) => r.id)).toEqual(['report-1', 'report-2']);
      expect(json(list)).toEqual(list);
      value(await worlds.createWorld(makeWorld({ id: 'world-2' })));
      expect(value(await reports.listReports('world-2'))).toEqual({ reports: [], failed: [] });
    });

    it('is idempotent for equal content and reports different content as integrity', async () => {
      const { results, reports } = await withScenario(create);
      value(await results.saveResult(makeStoredResult()));
      const first = value(await reports.saveReport(makeStoredReport()));
      expect(value(await reports.saveReport(makeStoredReport()))).toEqual(first);
      expect(
        error(await reports.saveReport(makeStoredReport({ report: { format: 1, other: 1 } }))),
      ).toMatchObject({ kind: 'integrity', resource: 'impact_report' });
      expect(value(await reports.getReport('report-1'))).toEqual(first);
    });

    it('requires a stored result of the same world', async () => {
      const { results, reports, worlds } = await withScenario(create);
      expect(error(await reports.saveReport(makeStoredReport()))).toMatchObject({
        kind: 'not_found',
        resource: 'scenario_result',
      });
      value(await results.saveResult(makeStoredResult()));
      value(await worlds.createWorld(makeWorld({ id: 'world-2' })));
      expect(
        error(await reports.saveReport(makeStoredReport({ worldId: 'world-2' }))),
      ).toMatchObject({ kind: 'not_found', resource: 'scenario_result' });
      expect(error(await reports.getReport('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'impact_report',
      });
      expect(error(await reports.listReports('nope'))).toMatchObject({
        kind: 'not_found',
        resource: 'world',
      });
    });

    it('validates the record, the format and the size without echoing values', async () => {
      const { results, reports } = await withScenario(create);
      value(await results.saveResult(makeStoredResult()));
      const secret = 'SECRET-VALUE-789';
      const bad = [
        makeStoredReport({ report: { format: 2, secret } }),
        makeStoredReport({ report: { secret } }),
        makeStoredReport({ report: null as never }),
        makeStoredReport({ createdAt: 1.5 }),
        makeStoredReport({ report: { format: 1, big: 'x'.repeat(1048576) } }),
      ];
      for (const record of bad) {
        const e = error(await reports.saveReport(record));
        expect(e.kind).toBe('validation');
        expect(JSON.stringify(e)).not.toContain(secret);
      }
      expect(value(await reports.listReports('world-1'))).toEqual({ reports: [], failed: [] });
    });

    it('deletes one report and keeps its result and the other reports', async () => {
      const { results, reports } = await withScenario(create);
      value(await results.saveResult(makeStoredResult()));
      value(await reports.saveReport(makeStoredReport()));
      value(await reports.saveReport(makeStoredReport({ id: 'report-2', createdAt: 9000 })));
      value(await reports.deleteReport('report-1'));
      expect(error(await reports.getReport('report-1')).kind).toBe('not_found');
      expect(value(await reports.listReports('world-1')).reports.map((r) => r.id)).toEqual([
        'report-2',
      ]);
      expect(value(await results.getResult('result-1')).id).toBe('result-1');
      expect(error(await reports.deleteReport('report-1')).kind).toBe('not_found');
      expect(error(await reports.deleteReport('nope')).kind).toBe('not_found');
    });

    it('removes a report with its result', async () => {
      const { results, reports, scenarios } = await withScenario(create);
      value(await results.saveResult(makeStoredResult()));
      value(await reports.saveReport(makeStoredReport()));
      value(await scenarios.deleteScenario('scenario-1'));
      expect(value(await reports.listReports('world-1'))).toEqual({ reports: [], failed: [] });
    });
  });
}

/** The canonical JSON and hash of event `digit`, to build a second event with the same hash. */
function sameContentAs(digit: string): Pick<NewProvenanceEvent, 'canonicalJson' | 'eventHash'> {
  const { canonicalJson, eventHash } = makeEvent(digit);
  return { canonicalJson, eventHash };
}

export function runRepositoryContracts(
  name: string,
  create: RepositoryFactory,
  hooks: BadRecordHooks = {},
): void {
  runWorldRepositoryContract(name, create);
  runScenarioRepositoryContract(name, create);
  runResultRepositoryContract(name, create, hooks);
  runReportRepositoryContract(name, create, hooks);
  runLayoutRepositoryContract(name, create);
  runProvenanceRepositoryContract(name, create, hooks);
}
