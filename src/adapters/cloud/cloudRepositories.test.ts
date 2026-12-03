import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { viemKeccak256 } from '../chain/keccak';
import { computeDatasetHash } from '../../core/events';
import { deepEqual } from '../../core/model/immutable';
import { createAttributes } from '../../core/model/serialize';
import type { AnchorTx, NewProvenanceEvent, NewWorld } from '../../core/model/types';
import type { AppError, Result } from '../../core/result';
import { OTHER_USER, TEST_USER, createFakeCloud } from '../../testing/fakeCloud';
import { NETWORK_FAILURE, createFakeSupabase } from '../../testing/fakeSupabase';
import {
  eventHashOf,
  hash,
  makeEvent,
  makeScenario,
  makeTransaction,
  makeVerification,
  makeWorld,
} from '../../testing/repository-contract';
import type { CloudClient, CloudResponse } from './cloudClient';
import { createCloudRepositories } from './cloudRepositories';
import type { CloudErrorClassification } from './classifyCloudError';

// Direct tests of the cloud repositories with real UUIDs, no id aliasing.
const W1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const W2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const world = (over: Partial<NewWorld> = {}): NewWorld => ({ ...makeWorld(), id: W1, ...over });
const event = (n: number, over: Partial<NewProvenanceEvent> = {}): NewProvenanceEvent => {
  // The cloud repository recomputes keccak256(canonicalJson), so every event carries its real hash.
  const canonicalJson = `{"n":"${String(n)}"}`;
  return {
    ...makeEvent(String(n % 10)),
    id: id(n),
    worldId: null,
    canonicalJson,
    eventHash: eventHashOf(canonicalJson),
    ...over,
  };
};
/** The canonical JSON and hash of event `n`, for a second event that has the same hash. */
const sameContent = (n: number): Partial<NewProvenanceEvent> => ({
  canonicalJson: event(n).canonicalJson,
  eventHash: event(n).eventHash,
});
const tx = (n: number, over: Partial<AnchorTx> = {}): AnchorTx => ({
  ...makeTransaction(String(n % 10)),
  id: id(100 + n),
  txHash: `0x${(1000 + n).toString(16).padStart(64, '0')}`,
  ...over,
});

/** Stored rows as text, for before and after comparisons (bigint values become strings). */
function snapshot(rows: readonly unknown[]): string {
  return JSON.stringify(rows, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
}

/** Applies `f` to a response body that is one row or a list of rows. */
function mapBody(d: unknown, f: (row: object) => object): unknown {
  if (Array.isArray(d)) return (d as object[]).map(f);
  return typeof d === 'object' && d !== null ? f(d) : d;
}

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.kind}`);
  return r.value;
}
function error<T>(r: Result<T>): AppError {
  if (r.ok) throw new Error('expected an error');
  return r.error;
}

function setup(options: Parameters<typeof createFakeSupabase>[0] = {}) {
  const backend = createFakeSupabase({ now: () => Date.UTC(2026, 0, 1), ...options });
  const seen: CloudErrorClassification[] = [];
  const { repos } = createFakeCloud({ backend, onCloudError: (c) => seen.push(c) });
  return { backend, repos, seen };
}

/** A client that lets a test rewrite what a table returns, to play a misbehaving backend. */
function tamper(
  inner: CloudClient,
  table: string,
  change: (data: unknown) => unknown,
): CloudClient {
  return {
    from: (name) => {
      const t = inner.from(name);
      if (name !== table) return t;
      const wrap = <Q extends PromiseLike<CloudResponse>>(q: Q): Q =>
        new Proxy(q, {
          get(target, prop, receiver) {
            if (prop === 'then') {
              return (ok: (r: CloudResponse) => unknown, bad: (e: unknown) => unknown) =>
                target.then((r) => ({ ...r, data: change(r.data) })).then(ok, bad);
            }
            const v = Reflect.get(target, prop, receiver) as unknown;
            return typeof v === 'function'
              ? (...args: unknown[]) => {
                  const out = (v as (...a: unknown[]) => unknown).apply(target, args);
                  return typeof out === 'object' && out !== null && 'then' in out
                    ? wrap(out as Q)
                    : out;
                }
              : v;
          },
        });
      return {
        select: (c) => wrap(t.select(c)),
        insert: (v) => wrap(t.insert(v)),
        update: (v) => wrap(t.update(v)),
        delete: () => wrap(t.delete()),
      };
    },
  };
}

describe('immutable provenance rows (design 5.4)', () => {
  it('ignores an identical append and returns the stored event, sending no update', async () => {
    const { backend, repos } = setup();
    const first = value(await repos.provenance.appendEvent(event(1)));
    const again = value(await repos.provenance.appendEvent(event(1)));
    expect(again).toEqual(first);
    expect(backend.rows('provenance_events')).toHaveLength(1);
    expect(
      backend.calls.some(
        (c) =>
          c.table === 'provenance_events' && (c.operation === 'update' || c.operation === 'delete'),
      ),
    ).toBe(false);
  });

  it('rejects every kind of different content under an existing id, and never overwrites', async () => {
    const { backend, repos } = setup();
    await repos.worlds.createWorld(world());
    value(await repos.provenance.appendEvent(event(1, { worldId: W1, entityKey: 'a' })));
    const before = snapshot(backend.rows('provenance_events'));
    const changes: Partial<NewProvenanceEvent>[] = [
      { canonicalJson: '{"changed":true}', eventHash: eventHashOf('{"changed":true}') },
      { salt: `0x${'22'.repeat(32)}` },
      { type: 'dataset_snapshot' },
      { worldId: null },
      { entityKey: 'b' },
    ];
    for (const change of changes) {
      expect(
        error(
          await repos.provenance.appendEvent(event(1, { worldId: W1, entityKey: 'a', ...change })),
        ),
      ).toMatchObject({
        kind: 'integrity',
        resource: 'provenance_event',
      });
    }
    const noEntityKey = { ...event(1, { worldId: W1 }) };
    expect(error(await repos.provenance.appendEvent(noEntityKey)).kind).toBe('integrity');
    expect(snapshot(backend.rows('provenance_events'))).toBe(before);
    expect(
      backend.calls.some(
        (c) =>
          c.table === 'provenance_events' && (c.operation === 'update' || c.operation === 'delete'),
      ),
    ).toBe(false);
  });

  it('keeps the same event hash unique per user, not across users', async () => {
    const backend = createFakeSupabase();
    const a = createFakeCloud({ backend, userId: TEST_USER }).repos;
    const b = createFakeCloud({ backend, userId: OTHER_USER }).repos;
    value(await a.provenance.appendEvent(event(1)));
    expect(error(await a.provenance.appendEvent(event(2, sameContent(1))))).toMatchObject({
      kind: 'conflict',
      reason: 'already_exists',
    });
    value(await b.provenance.appendEvent(event(2, sameContent(1))));
    // B cannot see or touch A's event: the same id reads as a new row only for B.
    expect(error(await b.provenance.getEvent(id(1))).kind).toBe('not_found');
  });

  it('treats an identical transaction as a no-op and a different one as integrity', async () => {
    const { backend, repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    value(await repos.provenance.appendEvent(event(2)));
    const t = tx(1);
    const stored = value(await repos.provenance.addTransaction(id(1), t));
    expect(value(await repos.provenance.addTransaction(id(1), t))).toEqual(stored);
    const rows = snapshot(backend.rows('anchor_transactions'));
    const changes: Partial<AnchorTx>[] = [
      { submittedAt: 5 },
      { contract: `0x${'c'.repeat(40)}` },
      { submitter: `0x${'d'.repeat(40)}` },
      { restored: true },
    ];
    for (const change of changes) {
      expect(error(await repos.provenance.addTransaction(id(1), { ...t, ...change })).kind).toBe(
        'integrity',
      );
    }
    // The same id under another event is different content too.
    expect(error(await repos.provenance.addTransaction(id(2), t)).kind).toBe('integrity');
    expect(snapshot(backend.rows('anchor_transactions'))).toBe(rows);
  });

  it('treats an identical verification as a no-op and any difference as integrity', async () => {
    const { backend, repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    value(await repos.provenance.appendEvent(event(2)));
    const c = makeVerification('1', { id: id(500) });
    const stored = value(await repos.provenance.addVerification(id(1), c));
    expect(value(await repos.provenance.addVerification(id(1), c))).toEqual(stored);
    const rows = snapshot(backend.rows('verification_checks'));
    for (const change of [
      { result: 'mismatch' as const },
      { blockNumber: '124' },
      { checkedAt: 1 },
      { onchainTimestamp: '5' },
      { restored: true },
    ]) {
      expect(error(await repos.provenance.addVerification(id(1), { ...c, ...change })).kind).toBe(
        'integrity',
      );
    }
    expect(error(await repos.provenance.addVerification(id(2), c)).kind).toBe('integrity');
    expect(snapshot(backend.rows('verification_checks'))).toBe(rows);
  });
});

describe('transactions and the receipt', () => {
  it('stores a terminal transaction as insert-pending then update, and returns it terminal', async () => {
    const { backend, repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    const t = tx(1, { receipt: 'success', blockNumber: '9007199254740993' });
    const stored = value(await repos.provenance.addTransaction(id(1), t));
    expect(stored).toEqual(t);
    expect(
      backend.calls.filter((c) => c.table === 'anchor_transactions').map((c) => c.operation),
    ).toEqual(['insert', 'update']);
    expect(value(await repos.provenance.getEvent(id(1))).transactions).toEqual([t]);
  });

  it.each(['success', 'reverted', 'dropped'] as const)(
    'rejects a restored transaction with receipt %s before any request and stores nothing',
    async (receipt) => {
      const { backend, repos } = setup();
      value(await repos.provenance.appendEvent(event(1)));
      const before = backend.calls.length;
      const e = error(
        await repos.provenance.addTransaction(
          id(1),
          tx(1, { receipt, blockNumber: '12', restored: true }),
        ),
      );
      expect(e.kind).toBe('validation');
      expect(JSON.stringify(e)).toContain('restored_must_be_pending');
      expect(backend.calls.length).toBe(before);
      expect(backend.rows('anchor_transactions')).toHaveLength(0);
    },
  );

  it('stores a restored pending transaction as restored and pending, then lets the receipt settle', async () => {
    const { repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    const t = tx(1, { restored: true });
    expect(value(await repos.provenance.addTransaction(id(1), t))).toEqual(t);
    const settled = value(
      await repos.provenance.updateTransactionReceipt(id(101), {
        receipt: 'success',
        blockNumber: '12',
      }),
    );
    expect(settled).toMatchObject({ receipt: 'success', blockNumber: '12', restored: true });
  });

  it('keeps block numbers above 2^53 exact, because they are requested as text', async () => {
    const { repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    value(await repos.provenance.addTransaction(id(1), tx(1)));
    const big = '9223372036854775807';
    expect(
      value(
        await repos.provenance.updateTransactionReceipt(id(101), {
          receipt: 'success',
          blockNumber: big,
        }),
      ).blockNumber,
    ).toBe(big);
    expect(value(await repos.provenance.getEvent(id(1))).transactions[0]?.blockNumber).toBe(big);
    value(
      await repos.provenance.addVerification(
        id(1),
        makeVerification('1', {
          id: id(500),
          blockNumber: big,
          onchainTimestamp: '9223372036854775806',
        }),
      ),
    );
    const check = value(await repos.provenance.getEvent(id(1))).verifications[0];
    expect([check?.blockNumber, check?.onchainTimestamp]).toEqual([big, '9223372036854775806']);
  });

  it('resumes a terminal add that stopped after the pending insert', async () => {
    const { backend, repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    const t = tx(1, { receipt: 'reverted', blockNumber: '7' });
    backend.failNext({
      table: 'anchor_transactions',
      operation: 'update',
      status: 0,
      error: NETWORK_FAILURE,
    });
    expect(error(await repos.provenance.addTransaction(id(1), t)).kind).toBe('unavailable');
    expect(value(await repos.provenance.getEvent(id(1))).transactions[0]?.receipt).toBe('pending');
    expect(value(await repos.provenance.addTransaction(id(1), t))).toEqual(t);
    expect(value(await repos.provenance.addTransaction(id(1), t))).toEqual(t);
    // A different terminal value is not a resume.
    expect(
      error(await repos.provenance.addTransaction(id(1), { ...t, receipt: 'success' })).kind,
    ).toBe('integrity');
  });

  it('does not touch a finished transaction: repeating the same update is a no-op, any other is invalid_transition', async () => {
    const { backend, repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    value(await repos.provenance.addTransaction(id(1), tx(1)));
    const done = value(
      await repos.provenance.updateTransactionReceipt(id(101), {
        receipt: 'success',
        blockNumber: '5',
      }),
    );
    const updates = backend.calls.filter((c) => c.operation === 'update').length;
    expect(
      value(
        await repos.provenance.updateTransactionReceipt(id(101), {
          receipt: 'success',
          blockNumber: '5',
        }),
      ),
    ).toEqual(done);
    expect(
      error(
        await repos.provenance.updateTransactionReceipt(id(101), {
          receipt: 'reverted',
          blockNumber: '5',
        }),
      ),
    ).toMatchObject({ kind: 'conflict', reason: 'invalid_transition' });
    expect(
      error(await repos.provenance.updateTransactionReceipt(id(101), { receipt: 'success' })),
    ).toMatchObject({ kind: 'conflict', reason: 'invalid_transition' });
    // Every update targets pending rows only, so the guard trigger never has to refuse one.
    expect(backend.calls.filter((c) => c.operation === 'update' && c.failed)).toHaveLength(0);
    expect(backend.calls.filter((c) => c.operation === 'update').length).toBe(updates + 3);
  });

  it('refuses a pending transaction that carries a block number, before any request', async () => {
    const { backend, repos } = setup();
    value(await repos.provenance.appendEvent(event(1)));
    const calls = backend.calls.length;
    expect(
      error(await repos.provenance.addTransaction(id(1), tx(1, { blockNumber: '5' }))).kind,
    ).toBe('validation');
    expect(backend.calls.length).toBe(calls);
  });
});

describe('writes are validated before any request', () => {
  const NUL = 'SECRET-text\u0000';
  it('sends nothing for text PostgreSQL cannot store, or for values over a column limit', async () => {
    const { backend, repos } = setup();
    const [first] = makeWorld().entities;
    if (!first) throw new Error('fixture');
    const bad: [string, NewWorld][] = [
      ['NUL in the name', world({ name: NUL })],
      ['lone surrogate in a flow type', world({ flowTypes: ['ok', 'x\ud800'] })],
      [
        'NUL in an attribute',
        world({ entities: [{ ...first, attributes: createAttributes([['k', NUL]]) }] }),
      ],
      [
        'entity description over 1,000 (core allows 2,000)',
        world({ entities: [{ ...first, description: 'd'.repeat(1001) }] }),
      ],
      [
        'attributes over the jsonb bound',
        world({
          entities: [{ ...first, attributes: createAttributes([['a', 'x'.repeat(8584)]]) }],
        }),
      ],
      ['a non-UUID world id', world({ id: 'world-1' })],
    ];
    for (const [, w] of bad) {
      const e = error(await repos.worlds.createWorld({ ...w, relationships: [] }));
      expect(e.kind).toBe('validation');
      expect(JSON.stringify(e)).not.toContain('SECRET');
    }
    expect(backend.calls).toHaveLength(0);
    expect(
      error(
        await repos.scenarios.createScenario(makeScenario({ id: id(1), worldId: W1, name: NUL })),
      ).kind,
    ).toBe('validation');
    expect(
      error(await repos.provenance.appendEvent(event(1, { canonicalJson: '{"a":"\u0000"}' }))).kind,
    ).toBe('validation');
    expect(
      error(
        await repos.provenance.addVerification(
          id(1),
          makeVerification('1', { id: id(2), blockNumber: '007' }),
        ),
      ).kind,
    ).toBe('validation');
    expect(
      error(
        await repos.provenance.addVerification(
          id(1),
          makeVerification('1', { id: id(2), contract: `0x${'A'.repeat(40)}` }),
        ),
      ).kind,
    ).toBe('validation');
    expect(backend.calls).toHaveLength(0);
  });

  it('answers a lookup with a non-UUID id as not_found without a request', async () => {
    const { backend, repos } = setup();
    expect(error(await repos.worlds.getWorld('world-1')).kind).toBe('not_found');
    expect(error(await repos.scenarios.getScenario('x')).kind).toBe('not_found');
    expect(error(await repos.provenance.getEvent('x')).kind).toBe('not_found');
    expect(error(await repos.layouts.getLayout('x')).kind).toBe('not_found');
    expect(error(await repos.worlds.deleteWorld('x')).kind).toBe('not_found');
    expect(value(await repos.provenance.listEvents({ worldId: 'x' })).events).toEqual([]);
    expect(backend.calls).toHaveLength(0);
  });
});

describe('createWorld', () => {
  function bigWorld(n: number, id0 = W1): NewWorld {
    const entities = Array.from({ length: n }, (_, i) => ({
      key: `e${String(i).padStart(5, '0')}`,
      type: 't',
      typeLabel: 'T',
      name: `n${String(i)}`,
      attributes: createAttributes([['i', String(i)]]),
    }));
    const relationships = Array.from({ length: n - 1 }, (_, i) => ({
      key: `r${String(i).padStart(5, '0')}`,
      type: 'l',
      typeLabel: 'L',
      source: `e${String(i).padStart(5, '0')}`,
      destination: `e${String(i + 1).padStart(5, '0')}`,
      attributes: createAttributes([]),
    }));
    return { ...makeWorld(), id: id0, entities, relationships };
  }

  it('uploads in chunks of 500 rows and completes with the dataset hash', async () => {
    const { backend, repos } = setup();
    const input = bigWorld(1201);
    const created = value(await repos.worlds.createWorld(input));
    const writes = backend.calls
      .filter((c) => c.operation === 'insert')
      .map((c) => [c.table, c.rows]);
    expect(writes).toEqual([
      ['worlds', 1],
      ['entities', 500],
      ['entities', 500],
      ['entities', 201],
      ['relationships', 500],
      ['relationships', 500],
      ['relationships', 200],
    ]);
    expect(created.entities).toHaveLength(1201);
    const expected = value(computeDatasetHash(input, viemKeccak256));
    expect(created.datasetHash).toBe(expected);
    expect(backend.rows('worlds')[0]).toMatchObject({
      import_status: 'complete',
      dataset_hash: expected,
      entity_count: 1201,
      relationship_count: 1200,
    });
  });

  it('reads back everything when the server returns at most 1,000 rows, or fewer', async () => {
    for (const maxRows of [1000, 300, 25]) {
      const { repos } = setup({ maxRows });
      value(await repos.worlds.createWorld(bigWorld(1100)));
      const got = value(await repos.worlds.getWorld(W1));
      expect([got.entities.length, got.relationships.length]).toEqual([1100, 1099]);
      expect(value(await repos.worlds.listWorlds())).toHaveLength(1);
    }
  });

  it('returns entities and relationships in key order (code units), whatever the database order', async () => {
    const { repos } = setup({ unorderedOrder: 'reverse' });
    const keys = ['b', 'B', 'a', 'é', 'A', 'z1', 'z10', 'z2', '😀', '\uffff'];
    const entities = keys.map((key) => ({
      key,
      type: 't',
      typeLabel: 'T',
      name: key,
      attributes: createAttributes([]),
    }));
    const got = value(await repos.worlds.createWorld({ ...world(), entities, relationships: [] }));
    expect(got.entities.map((e) => e.key)).toEqual([...keys].sort());
  });

  it('refuses a dataset hash that does not match the data', async () => {
    const { backend, repos } = setup();
    expect(error(await repos.worlds.createWorld(world({ datasetHash: hash('7') })))).toMatchObject({
      kind: 'validation',
    });
    expect(backend.calls).toHaveLength(0);
    const ok = value(computeDatasetHash(world(), viemKeccak256));
    expect(value(await repos.worlds.createWorld(world({ datasetHash: ok }))).datasetHash).toBe(ok);
  });

  it('leaves a half-written world as it is when a step fails, and never deletes it', async () => {
    for (const [table, operation, entities] of [
      ['entities', 'insert', 0],
      ['relationships', 'insert', 3],
      ['worlds', 'update', 3],
    ] as const) {
      const { backend, repos } = setup();
      backend.failNext({
        table,
        operation,
        status: 503,
        error: { code: '', message: 'down', details: '', hint: '' },
      });
      expect(error(await repos.worlds.createWorld(world())).kind).toBe('unavailable');
      // The world row stays, still uploading and at revision 1.
      expect(backend.rows('worlds')).toHaveLength(1);
      expect(backend.rows('worlds')[0]).toMatchObject({
        id: W1,
        import_status: 'uploading',
        revision: 1,
      });
      expect(backend.rows('entities')).toHaveLength(entities);
      // No automatic delete (or any other cleanup request) was made.
      expect(backend.calls.filter((c) => c.operation === 'delete')).toEqual([]);
      // Reads hide it.
      expect(value(await repos.worlds.listWorlds())).toEqual([]);
      expect(error(await repos.worlds.getWorld(W1)).kind).toBe('not_found');
      // Re-running the same upload resumes the stored world (details in cloudWorldUpload.test.ts).
      expect(value(await repos.worlds.createWorld(world())).id).toBe(W1);
      expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete', revision: 1 });
    }
  });

  it('classifies the failure of a lost completion response without deleting the world', async () => {
    const { backend, repos, seen } = setup();
    backend.failNext({
      table: 'worlds',
      operation: 'update',
      status: 0,
      error: NETWORK_FAILURE,
    });
    expect(error(await repos.worlds.createWorld(world())).kind).toBe('unavailable');
    expect(seen).toHaveLength(1);
    expect(backend.calls.some((c) => c.operation === 'delete')).toBe(false);
    expect(backend.rows('worlds')).toHaveLength(1);
  });

  it('does not delete an existing world when the id is taken', async () => {
    const { backend, repos } = setup();
    value(await repos.worlds.createWorld(world()));
    expect(error(await repos.worlds.createWorld(world({ name: 'Other' })))).toMatchObject({
      kind: 'conflict',
      reason: 'already_exists',
    });
    expect(backend.rows('worlds')).toHaveLength(1);
    expect(backend.rows('entities')).toHaveLength(3);
    expect(value(await repos.worlds.getWorld(W1)).name).toBe('Test world');
  });

  it('shows only complete worlds', async () => {
    const { backend, repos } = setup();
    await backend
      .client(TEST_USER)
      .from('worlds')
      .insert({ id: W2, name: 'half', source_label: 's', is_synthetic: false });
    expect(value(await repos.worlds.listWorlds())).toEqual([]);
    expect(error(await repos.worlds.getWorld(W2)).kind).toBe('not_found');
    expect(error(await repos.worlds.updateWorldMetadata(W2, { name: 'x' }, 1)).kind).toBe(
      'not_found',
    );
    expect(error(await repos.scenarios.listScenarios(W2)).kind).toBe('not_found');
    expect(error(await repos.layouts.getLayout(W2)).kind).toBe('not_found');
  });

  it('starts at revision 1: completing the upload does not bump it, the next update does', async () => {
    const { backend, repos } = setup();
    const created = value(await repos.worlds.createWorld(world()));
    expect(created.revision).toBe(1);
    expect(backend.rows('worlds')[0]).toMatchObject({ import_status: 'complete', revision: 1 });
    expect(value(await repos.worlds.updateWorldMetadata(W1, { name: 'x' }, 1)).revision).toBe(2);
  });

  it('ignores a revision or createdAt that a caller adds to the input (server-assigned)', async () => {
    const { repos } = setup();
    const sneaky = { ...world(), revision: 7, createdAt: 5 } as NewWorld;
    const created = value(await repos.worlds.createWorld(sneaky));
    expect(created.revision).toBe(1);
    expect(created.createdAt).not.toBe(5);
  });

  it('round-trips hostile strings through the repository and the fake (property)', async () => {
    const text = fc
      .oneof(
        fc.constantFrom(
          '__proto__',
          '"',
          "'",
          '\\',
          '\n',
          '\u202e',
          '😀',
          '%',
          ';--',
          '\u007f',
          '\u2028',
        ),
        fc.string({ unit: 'grapheme', maxLength: 6 }),
      )
      .filter((s) => s.length > 0);
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(text, { minLength: 1, maxLength: 4 }),
        text,
        text,
        async (keys, name, value1) => {
          const { repos } = setup();
          const entities = keys.map((key, i) => ({
            key,
            type: name,
            typeLabel: name,
            name: key,
            attributes: createAttributes([
              [value1, key],
              [key, value1],
            ]),
            ...(i % 2 === 0 ? { description: value1 } : {}),
          }));
          const input: NewWorld = {
            ...world(),
            name: name.slice(0, 120),
            flowTypes: [value1, name],
            entities,
            relationships: [],
          };
          const created = value(await repos.worlds.createWorld(input));
          const sorted = [...entities].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
          expect(deepEqual(created.entities, sorted)).toBe(true);
          expect(created.flowTypes).toEqual([value1, name]);
          expect(created.name).toBe(input.name);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('ownership and untrusted rows (R-19.3 AC3)', () => {
  it("does not show one user another user's data", async () => {
    const backend = createFakeSupabase();
    const a = createFakeCloud({ backend, userId: TEST_USER }).repos;
    const b = createFakeCloud({ backend, userId: OTHER_USER }).repos;
    value(await a.worlds.createWorld(world()));
    value(await a.scenarios.createScenario(makeScenario({ id: id(1), worldId: W1 })));
    value(await a.layouts.applyLayout(W1, { a: [1, 2] }, 0));
    expect(value(await b.worlds.listWorlds())).toEqual([]);
    expect(error(await b.worlds.getWorld(W1)).kind).toBe('not_found');
    expect(error(await b.scenarios.getScenario(id(1))).kind).toBe('not_found');
    expect(error(await b.layouts.getLayout(W1)).kind).toBe('not_found');
    expect(error(await b.worlds.deleteWorld(W1)).kind).toBe('not_found');
    expect(
      error(await b.scenarios.createScenario(makeScenario({ id: id(2), worldId: W1 }))).kind,
    ).toBe('not_found');
    expect(value(await a.worlds.listWorlds())).toHaveLength(1);
  });

  it('reports an integrity error, not an exception, when a row belongs to another user', async () => {
    const { backend } = setup();
    const honest = createCloudRepositories({
      client: backend.client(TEST_USER),
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    value(await honest.worlds.createWorld(world()));
    const lying = createCloudRepositories({
      client: backend.client(TEST_USER),
      userId: OTHER_USER,
      keccak256: viemKeccak256,
    });
    expect(error(await lying.worlds.getWorld(W1))).toMatchObject({
      kind: 'integrity',
      resource: 'world',
    });
    expect(error(await lying.worlds.listWorlds()).kind).toBe('integrity');
  });

  it('reports an integrity error for a row that fails validation, without echoing it', async () => {
    const { backend } = setup();
    const honest = createCloudRepositories({
      client: backend.client(TEST_USER),
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    value(await honest.worlds.createWorld(world()));
    value(await honest.provenance.appendEvent(event(1)));
    const SECRET = 'SECRET-attribute-value';
    const badEntities = tamper(backend.client(TEST_USER), 'entities', (d) =>
      mapBody(d, (r) => ({ ...r, attributes: { a: 5, b: SECRET } })),
    );
    const r1 = createCloudRepositories({
      client: badEntities,
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    const e1 = error(await r1.worlds.getWorld(W1));
    expect(e1).toMatchObject({ kind: 'integrity', resource: 'world' });
    expect(JSON.stringify(e1)).not.toContain(SECRET);
    const badEvent = tamper(backend.client(TEST_USER), 'provenance_events', (d) =>
      mapBody(d, (r) => ({ ...r, event_hash: SECRET })),
    );
    const r2 = createCloudRepositories({
      client: badEvent,
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    expect(error(await r2.provenance.getEvent(id(1)))).toMatchObject({
      kind: 'integrity',
      resource: 'provenance_event',
    });
    // A row the mappers reject (here a malformed hash) is skipped and flagged, not echoed.
    const listed = value(await r2.provenance.listEvents());
    expect(listed.events).toEqual([]);
    expect(listed.failed).toEqual([{ id: id(1), reason: 'invalid_record' }]);
    expect(JSON.stringify(listed)).not.toContain(SECRET);
    const nullBody = tamper(backend.client(TEST_USER), 'worlds', () => ({ unexpected: 'shape' }));
    const r3 = createCloudRepositories({
      client: nullBody,
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    expect(error(await r3.worlds.getWorld(W1)).kind).toBe('integrity');
  });

  it('does not crash on a body that is not rows at all', async () => {
    const { backend } = setup();
    const odd = tamper(backend.client(TEST_USER), 'worlds', () => 'not rows');
    const repos = createCloudRepositories({
      client: odd,
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    expect(value(await repos.worlds.listWorlds())).toEqual([]);
    expect(error(await repos.worlds.getWorld(W1)).kind).toBe('integrity');
  });
});

describe('integrity errors carry an id only when it is a UUID', () => {
  const HOSTILE = [
    '<script>alert(1)</script>-HOSTILE',
    "x'; drop table worlds; --",
    'x'.repeat(200_000),
  ];

  async function seeded() {
    const { backend } = setup();
    const honest = createCloudRepositories({
      client: backend.client(TEST_USER),
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    value(await honest.worlds.createWorld(world()));
    value(
      await honest.scenarios.createScenario(makeScenario({ id: id(1), worldId: W1, changes: [] })),
    );
    value(await honest.provenance.appendEvent(event(1)));
    const as = (table: string, change: (r: object) => object) =>
      createCloudRepositories({
        client: tamper(backend.client(TEST_USER), table, (d) => mapBody(d, change)),
        userId: TEST_USER,
        keccak256: viemKeccak256,
      });
    return { as };
  }

  type Repos = ReturnType<typeof createCloudRepositories>;
  const cases: [string, string, string, (r: Repos) => Promise<Result<unknown>>][] = [
    ['worlds.listWorlds', 'worlds', W1, (r) => r.worlds.listWorlds()],
    ['scenarios.listScenarios', 'scenarios', id(1), (r) => r.scenarios.listScenarios(W1)],
    ['provenance.getEvent', 'provenance_events', id(1), (r) => r.provenance.getEvent(id(1))],
  ];

  for (const [name, table, validId, read] of cases) {
    it(`${name}: includes a valid UUID id`, async () => {
      const { as } = await seeded();
      const e = error(await read(as(table, (r) => ({ ...r, name: 5, event_hash: 5 }))));
      expect(e.kind).toBe('integrity');
      expect(e).toMatchObject({ id: validId });
    });

    it(`${name}: omits an invalid, hostile or huge id and echoes it nowhere`, async () => {
      const { as } = await seeded();
      for (const bad of HOSTILE) {
        const e = error(await read(as(table, (r) => ({ ...r, id: bad }))));
        expect(e.kind).toBe('integrity');
        expect('id' in e).toBe(false);
        const text = JSON.stringify(e);
        expect(text).not.toContain(bad.slice(0, 20));
        expect(text.length).toBeLessThan(500);
      }
    });
  }

  it('provenance.listEvents: skips a rejected row and reports its UUID id', async () => {
    const { as } = await seeded();
    const listed = value(
      await as('provenance_events', (r) => ({ ...r, event_hash: 5 })).provenance.listEvents(),
    );
    expect(listed).toEqual({
      events: [],
      failed: [{ id: id(1), reason: 'invalid_record' }],
    });
  });

  it('provenance.listEvents: reports null for an invalid, hostile or huge id and echoes it nowhere', async () => {
    const { as } = await seeded();
    for (const bad of HOSTILE) {
      const listed = value(
        await as('provenance_events', (r) => ({ ...r, id: bad })).provenance.listEvents(),
      );
      expect(listed.events).toEqual([]);
      expect(listed.failed).toEqual([{ id: null, reason: 'invalid_record' }]);
      expect(JSON.stringify(listed)).not.toContain(bad.slice(0, 20));
    }
  });
});

describe('failed calls become fixed AppErrors and are classified', () => {
  const cases: [string, number, { code: string; message: string }, string, string][] = [
    ['network failure', 0, NETWORK_FAILURE, 'unavailable', 'cloud_unavailable'],
    ['HTTP 503', 503, { code: '', message: 'down' }, 'unavailable', 'cloud_unavailable'],
    ['HTTP 500', 500, { code: '', message: 'oops' }, 'unavailable', 'transient'],
    ['HTTP 429', 429, { code: '', message: 'slow down' }, 'unavailable', 'transient'],
    [
      'read-only database',
      400,
      { code: '25006', message: 'cannot execute INSERT in a read-only transaction' },
      'unavailable',
      'capacity',
    ],
    ['HTTP 402', 402, { code: '', message: 'payment required' }, 'unavailable', 'capacity'],
    [
      'request too large',
      413,
      { code: '', message: 'Payload Too Large' },
      'unavailable',
      'too_large',
    ],
    [
      'expired session',
      401,
      { code: 'PGRST303', message: 'JWT expired' },
      'permission_denied',
      'auth',
    ],
    [
      'RLS denial',
      403,
      { code: '42501', message: 'new row violates row-level security policy' },
      'permission_denied',
      'permanent',
    ],
    ['unexpected rejection', 400, { code: '23514', message: 'check' }, 'internal', 'permanent'],
    ['unrecognized', 302, { code: 'ZZ', message: 'x' }, 'unavailable', 'unknown'],
  ];
  for (const [name, status, e, kind, cls] of cases) {
    it(`${name} gives ${kind} and class ${cls}`, async () => {
      const SECRET = 'SECRET-server-text';
      const { backend, repos, seen } = setup();
      backend.failNext({
        times: 10,
        status,
        error: { ...e, message: `${e.message} ${SECRET}`, details: SECRET, hint: SECRET },
      });
      const results: Result<unknown>[] = [
        await repos.worlds.listWorlds(),
        await repos.worlds.getWorld(W1),
        await repos.scenarios.getScenario(id(1)),
        await repos.layouts.getLayout(W1),
        await repos.provenance.listEvents(),
        await repos.provenance.getEvent(id(1)),
      ];
      for (const result of results) {
        expect(error(result).kind).toBe(kind);
        expect(JSON.stringify(result)).not.toContain(SECRET);
        expect(JSON.stringify(result)).not.toContain('SECRET');
      }
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((c) => c.class === cls)).toBe(true);
      expect(JSON.stringify(seen)).not.toContain('SECRET');
    });
  }

  it("reports a capacity rejection to the observer and never loses the caller's data", async () => {
    const { backend, repos, seen } = setup();
    value(await repos.worlds.createWorld(world()));
    backend.failNext({
      table: 'provenance_events',
      operation: 'insert',
      status: 400,
      error: {
        code: '25006',
        message: 'cannot execute INSERT in a read-only transaction',
        details: '',
        hint: '',
      },
    });
    expect(error(await repos.provenance.appendEvent(event(1))).kind).toBe('unavailable');
    expect(seen.at(-1)).toMatchObject({
      class: 'capacity',
      capacitySignal: 'db_read_only_sqlstate',
    });
    expect(backend.rows('provenance_events')).toHaveLength(0);
    expect(value(await repos.provenance.appendEvent(event(1))).id).toBe(id(1)); // the retry works
    expect(value(await repos.worlds.getWorld(W1)).entities).toHaveLength(3);
  });

  it('treats a throw from the client like a failed request', async () => {
    const throwing: CloudClient = {
      from: () => {
        throw new Error('boom');
      },
    };
    const repos = createCloudRepositories({
      client: throwing,
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    await expect(repos.worlds.listWorlds()).rejects.toThrow('boom'); // a programming error stays loud
    const rejecting: CloudClient = {
      from: () => ({
        select: () => {
          const q = {
            select: () => q,
            eq: () => q,
            in: () => q,
            is: () => q,
            order: () => q,
            range: () => q,
            single: () => q,
            maybeSingle: () => q,
            then: (_ok: unknown, bad: (e: unknown) => unknown) =>
              bad(new TypeError('Failed to fetch')),
          };
          return q as never;
        },
        insert: () => {
          throw new Error('unused');
        },
        update: () => {
          throw new Error('unused');
        },
        delete: () => {
          throw new Error('unused');
        },
      }),
    };
    const seen: CloudErrorClassification[] = [];
    const r2 = createCloudRepositories({
      client: rejecting,
      userId: TEST_USER,
      keccak256: viemKeccak256,
      onCloudError: (c) => seen.push(c),
      isOnline: () => false,
    });
    expect(error(await r2.worlds.listWorlds()).kind).toBe('unavailable');
    expect(seen[0]).toMatchObject({ class: 'offline' });
  });
});

describe('layouts, scenarios and listings', () => {
  it('keeps "__proto__" and "-0" in layouts as the mappers decide', async () => {
    const { repos } = setup();
    const entities = ['__proto__', 'constructor', 'a'].map((key) => ({
      key,
      type: 't',
      typeLabel: 'T',
      name: key,
      attributes: createAttributes([]),
    }));
    value(await repos.worlds.createWorld({ ...world(), entities, relationships: [] }));
    const moves = JSON.parse('{"__proto__":[1,-0],"constructor":[2,3]}') as Record<
      string,
      [number, number]
    >;
    const stored = value(await repos.layouts.applyLayout(W1, moves, 0));
    expect(Object.getOwnPropertyDescriptor(stored.positions, '__proto__')?.value).toEqual([1, 0]);
    expect(Object.getOwnPropertyDescriptor(stored.positions, 'constructor')?.value).toEqual([2, 3]);
    const next = value(await repos.layouts.applyLayout(W1, { a: [9, 9] }, 1));
    expect(Object.keys(next.positions).sort()).toEqual(['__proto__', 'a', 'constructor']);
    expect(next.previous?.revision).toBe(1);
    expect(({} as Record<string, unknown>).constructor).toBe(Object);
  });

  it('turns a lost race for the first layout into revision_mismatch', async () => {
    const { backend, repos } = setup();
    value(await repos.worlds.createWorld(world()));
    const rival = createFakeCloud({ backend }).repos;
    // Before our insert, a second client stores the first layout.
    const racing: CloudClient = {
      from: (name) => {
        const t = backend.client(TEST_USER).from(name);
        if (name !== 'world_layouts') return t;
        return {
          ...t,
          insert: (v) => {
            const q = t.insert(v);
            void rival.layouts.applyLayout(W1, { b: [1, 1] }, 0);
            return q;
          },
        };
      },
    };
    const mine = createCloudRepositories({
      client: racing,
      userId: TEST_USER,
      keccak256: viemKeccak256,
    });
    const result = await mine.layouts.applyLayout(W1, { a: [5, 5] }, 0);
    // Either writer may win; the loser is told to rebase, and exactly one layout exists.
    expect(backend.rows('world_layouts')).toHaveLength(1);
    if (!result.ok)
      expect(result.error).toMatchObject({ kind: 'conflict', reason: 'revision_mismatch' });
  });

  it('turns a stale update into revision_mismatch even when the row changed after our read', async () => {
    const { backend, repos } = setup();
    value(await repos.worlds.createWorld(world()));
    value(await repos.layouts.applyLayout(W1, { a: [1, 1] }, 0));
    const other = createFakeCloud({ backend }).repos;
    value(await other.layouts.applyLayout(W1, { b: [2, 2] }, 1));
    expect(error(await repos.layouts.applyLayout(W1, { c: [3, 3] }, 1))).toMatchObject({
      kind: 'conflict',
      reason: 'revision_mismatch',
    });
    expect(value(await repos.layouts.getLayout(W1)).positions).toEqual({ a: [1, 1], b: [2, 2] });
  });

  it('lists scenarios in creation order, and checks entity keys in batches', async () => {
    const { repos } = setup({ unorderedOrder: 'reverse' });
    const entities = Array.from({ length: 45 }, (_, i) => ({
      key: `k${String(i)}`,
      type: 't',
      typeLabel: 'T',
      name: 'n',
      attributes: createAttributes([]),
    }));
    value(await repos.worlds.createWorld({ ...world(), entities, relationships: [] }));
    for (let i = 1; i <= 5; i++)
      value(
        await repos.scenarios.createScenario(
          makeScenario({ id: id(i), worldId: W1, name: `s${String(i)}`, changes: [] }),
        ),
      );
    expect(value(await repos.scenarios.listScenarios(W1)).map((s) => s.name)).toEqual([
      's1',
      's2',
      's3',
      's4',
      's5',
    ]);
    const many = entities.map((e) => ({
      kind: 'set_state' as const,
      entityKey: e.key,
      state: 'offline' as const,
    }));
    expect(
      value(
        await repos.scenarios.createScenario(
          makeScenario({ id: id(9), worldId: W1, changes: many }),
        ),
      ).changes,
    ).toHaveLength(45);
    const unknown = [
      ...many.slice(0, 44),
      { kind: 'set_state' as const, entityKey: 'zzz', state: 'offline' as const },
    ];
    expect(
      error(
        await repos.scenarios.createScenario(
          makeScenario({ id: id(10), worldId: W1, changes: unknown }),
        ),
      ),
    ).toMatchObject({
      kind: 'validation',
      issues: [{ field: 'changes[44].entityKey', issue: 'unknown_entity' }],
    });
  });

  it('lists events with their children, in append order, across more events than one batch', async () => {
    const { repos } = setup({ unorderedOrder: 'reverse' });
    value(await repos.worlds.createWorld(world()));
    for (let i = 1; i <= 120; i++) {
      value(await repos.provenance.appendEvent(event(i, { worldId: i % 2 === 0 ? W1 : null })));
      if (i % 10 === 0) {
        value(await repos.provenance.addTransaction(id(i), tx(i)));
        value(
          await repos.provenance.addVerification(
            id(i),
            makeVerification('1', { id: id(1000 + i), checkedAt: 5000 + i }),
          ),
        );
      }
    }
    const all = value(await repos.provenance.listEvents()).events;
    expect(all.map((e) => e.id)).toEqual(Array.from({ length: 120 }, (_, i) => id(i + 1)));
    expect(all.filter((e) => e.transactions.length > 0).map((e) => e.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => id((i + 1) * 10)),
    );
    const inWorld = value(await repos.provenance.listEvents({ worldId: W1 })).events;
    expect(inWorld).toHaveLength(60);
    expect(inWorld.filter((e) => e.verifications.length === 1)).toHaveLength(12);
    expect(value(await repos.provenance.listEvents({ worldId: null })).events).toHaveLength(60);
    expect(all.find((e) => e.id === id(10))?.verifications[0]?.id).toBe(id(1010));
  });

  it('keeps events when their world is deleted, with worldId null', async () => {
    const { repos } = setup();
    value(await repos.worlds.createWorld(world()));
    value(await repos.provenance.appendEvent(event(1, { worldId: W1 })));
    value(await repos.worlds.deleteWorld(W1));
    expect(value(await repos.provenance.getEvent(id(1))).worldId).toBeNull();
    expect(
      value(await repos.provenance.listEvents({ worldId: null })).events.map((e) => e.id),
    ).toEqual([id(1)]);
  });
});
