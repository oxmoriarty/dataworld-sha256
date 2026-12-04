import { describe, expect, it } from 'vitest';
import { OPERATION_KINDS, isOperationKind, type OutboxOperation } from './operations';
import {
  blockerOf,
  dependenciesOf,
  malformed,
  registeredKinds,
  registryIsClosed,
} from './registry';

// Design 5.2: the closed set of kinds. Adding or removing one is a change to a stored format and
// to the design table, so this list is written out here and not derived.
const CLOSED_SET = [
  'world.create',
  'world.upload_entities',
  'world.upload_relationships',
  'world.complete',
  'world.update_meta',
  'world.delete',
  'layout.apply',
  'layout.reset',
  'layout.restore_previous',
  'scenario.upsert',
  'scenario.delete',
  'result.insert',
  'report.insert',
  'report.delete',
  'event.insert',
  'event.delete',
  'tx.insert',
  'tx.update_receipt',
  'verification.insert',
  'file.reserve',
  'file.mark_uploaded',
  'file.delete',
  'backup.reserve',
  'backup.mark_uploaded',
  'backup.delete',
];

let seq = 0;
function op(
  kind: OutboxOperation['kind'],
  worldId: string | null,
  payload: unknown,
): OutboxOperation {
  seq += 1;
  return {
    id: `op-${String(seq)}`,
    seq,
    userId: 'u',
    worldId,
    kind,
    payload,
    state: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    createdAt: 0,
  };
}

const chunk = (worldId: string, index = 0) => ({ worldId, index, size: 500, count: 3 });

describe('operation registry', () => {
  it('lists exactly the closed set of kinds', () => {
    expect([...OPERATION_KINDS]).toEqual(CLOSED_SET);
    expect([...registeredKinds()].sort()).toEqual([...CLOSED_SET].sort());
    expect(registryIsClosed()).toBe(true);
  });

  it('recognises only kinds of the set', () => {
    for (const kind of CLOSED_SET) expect(isOperationKind(kind)).toBe(true);
    expect(isOperationKind('world.rename')).toBe(false);
    expect(isOperationKind('')).toBe(false);
    expect(isOperationKind(7)).toBe(false);
  });

  it('reports an unknown kind and a bad payload as malformed', () => {
    expect(malformed({ kind: 'world.rename' as never, payload: {} })).toBe('unknown_kind');
    expect(malformed({ kind: 'world.delete', payload: {} })).toBe('bad_payload');
    expect(malformed({ kind: 'world.delete', payload: null })).toBe('bad_payload');
    expect(malformed({ kind: 'world.delete', payload: { worldId: 'w' } })).toBeNull();
    expect(malformed({ kind: 'world.upload_entities', payload: { ...chunk('w'), size: 0 } })).toBe(
      'bad_payload',
    );
  });
});

describe('ordering and dependency rules', () => {
  it('a world waits for its own earlier operations, in seq order', () => {
    const create = op('world.create', 'w', {
      world: { id: 'w', name: 'n', datasetHash: '0x', entityCount: 1, relationshipCount: 0 },
    });
    const upload = op('world.upload_entities', 'w', chunk('w'));
    const complete = op('world.complete', 'w', {
      worldId: 'w',
      datasetHash: '0x',
      entityCount: 1,
      relationshipCount: 0,
    });
    const all = [create, upload, complete];
    expect(blockerOf(create, all)).toBeNull();
    expect(blockerOf(upload, all)).toBe(create);
    expect(blockerOf(complete, all)).toBe(create);
  });

  it('everything else of a world waits for the world operations', () => {
    const create = op('world.create', 'w', {
      world: { id: 'w', name: 'n', datasetHash: '0x', entityCount: 0, relationshipCount: 0 },
    });
    const layout = op('layout.reset', 'w', { worldId: 'w' });
    const scenario = op('scenario.delete', 'w', { id: 's' });
    expect(blockerOf(layout, [create, layout, scenario])).toBe(create);
    expect(blockerOf(scenario, [create, layout, scenario])).toBe(create);
  });

  it('operations of different worlds do not wait for each other', () => {
    const a = op('world.upload_entities', 'a', chunk('a'));
    const b = op('world.upload_entities', 'b', chunk('b'));
    const layoutB = op('layout.reset', 'b', { worldId: 'b' });
    expect(blockerOf(b, [a, b])).toBeNull();
    expect(blockerOf(layoutB, [a, b, layoutB])).toBe(b);
  });

  it('a failed or blocked operation holds back only its dependants', () => {
    const scenario = op('scenario.upsert', 'w', {
      mode: 'create',
      scenario: { id: 's1', worldId: 'w' },
    });
    const other = op('scenario.delete', 'w', { id: 's2' });
    const result = op('result.insert', 'w', { record: { id: 'r1', scenarioId: 's1' } });
    const report = op('report.insert', 'w', { record: { id: 'p1', scenarioResultId: 'r1' } });
    const all = [scenario, other, result, report];
    expect(blockerOf(other, all)).toBeNull();
    expect(blockerOf(result, all)).toBe(scenario);
    expect(blockerOf(report, all)).toBe(result);
  });

  it('an event waits for its events operations; its records wait for the event', () => {
    const event = op('event.insert', null, { event: { id: 'e1' } });
    const tx = op('tx.insert', null, { eventId: 'e1', transaction: { id: 't1' } });
    const receipt = op('tx.update_receipt', null, { transactionId: 't1', update: {} });
    const check = op('verification.insert', null, { eventId: 'e1', check: { id: 'v1' } });
    const otherEvent = op('event.insert', null, { event: { id: 'e2' } });
    const all = [event, tx, receipt, check, otherEvent];
    expect(blockerOf(tx, all)).toBe(event);
    expect(blockerOf(receipt, all)).toBe(tx);
    expect(blockerOf(check, all)).toBe(event);
    expect(blockerOf(otherEvent, all)).toBeNull();
  });

  it('a world deletion waits for every earlier operation of the world', () => {
    const layout = op('layout.reset', 'w', { worldId: 'w' });
    const other = op('layout.reset', 'x', { worldId: 'x' });
    const del = op('world.delete', 'w', { worldId: 'w' });
    expect(blockerOf(del, [layout, other, del])).toBe(layout);
    expect(blockerOf(del, [other, del])).toBeNull();
  });

  it('a report deletion waits for the same report and nothing else', () => {
    const insert = op('report.insert', 'w', { record: { id: 'p1', scenarioResultId: 'r1' } });
    const del = op('report.delete', 'w', { id: 'p1' });
    const other = op('report.delete', 'w', { id: 'p2' });
    expect(blockerOf(del, [insert, del, other])).toBe(insert);
    expect(blockerOf(other, [insert, del, other])).toBeNull();
    expect(malformed({ kind: 'report.delete', payload: {} })).toBe('bad_payload');
    expect(malformed({ kind: 'report.delete', payload: { id: 'p1' } })).toBeNull();
  });

  it('backup steps order by backup and need their world only when reserving', () => {
    const create = op('world.create', 'w', {
      world: { id: 'w', name: 'n', datasetHash: '0x', entityCount: 0, relationshipCount: 0 },
    });
    const reserve = op('backup.reserve', 'w', {
      id: 'b1',
      worldId: 'w',
      name: 'n',
      sizeBytes: 1,
      sha256: 's',
      gzip: false,
    });
    const orphan = op('backup.reserve', null, {
      id: 'b2',
      worldId: null,
      name: 'n',
      sizeBytes: 1,
      sha256: 's',
      gzip: true,
    });
    const mark = op('backup.mark_uploaded', null, { id: 'b1' });
    const del = op('backup.delete', null, { id: 'b1' });
    const all = [create, reserve, orphan, mark, del];
    expect(blockerOf(reserve, all)).toBe(create);
    expect(blockerOf(orphan, all)).toBeNull();
    expect(blockerOf(mark, all)).toBe(reserve);
    expect(blockerOf(del, all)).toBe(reserve);
    expect(dependenciesOf(orphan).requires).toEqual([]);
  });

  it('names the subject of each operation', () => {
    expect(
      dependenciesOf(
        op('world.complete', 'w', {
          worldId: 'w',
          datasetHash: 'h',
          entityCount: 0,
          relationshipCount: 0,
        }),
      ).subject,
    ).toBe('world:w');
    expect(dependenciesOf(op('layout.reset', 'w', { worldId: 'w' }))).toEqual({
      subject: 'layout:w',
      requires: ['world:w'],
    });
  });
});
