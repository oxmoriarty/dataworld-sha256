import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deepEqual } from '../../core/model/immutable';
import { createAttributes } from '../../core/model/serialize';
import type {
  AnchorTx,
  Entity,
  NewProvenanceEvent,
  Relationship,
  Scenario,
  StoredLayout,
  VerificationCheck,
} from '../../core/model/types';
import { makeWorld } from '../../testing/repository-contract/fixtures';
import {
  anchorTxFromRow,
  anchorTxToRows,
  entityFromRow,
  entityToRow,
  eventFromRows,
  eventToRow,
  fromRows,
  layoutFromRow,
  layoutToRow,
  receiptUpdateToRow,
  relationshipFromRow,
  relationshipToRow,
  scenarioFromRow,
  scenarioPatchToRow,
  scenarioToRow,
  toRows,
  verificationFromRow,
  verificationToRow,
  worldPatchToRow,
  worldSummaryFromRow,
  type StoredWorldRows,
  type WorldInput,
} from './mappers';
import { MAX_TIMESTAMP_MS } from './rowCodec';
import { DataIntegrityError, RowValidationError, type RowIssueReason } from './rowErrors';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const WORLD = '33333333-3333-4333-8333-333333333333';
const HASH = `0x${'ab'.repeat(32)}`;
const ADDRESS = `0x${'a'.repeat(40)}`;
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** The first element of a list the test knows is not empty. */
function head<T>(list: readonly T[]): T {
  const head = list[0];
  if (head === undefined) throw new Error('empty fixture list');
  return head;
}

const short = (v: unknown): string => {
  const t = (JSON.stringify(v) as string | undefined) ?? 'undefined';
  return t.length > 32 ? `${t.slice(0, 29)}...` : t;
};

// ---- helpers -------------------------------------------------------------------------------

function writeFails(fn: () => unknown): RowValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(RowValidationError);
    return e as RowValidationError;
  }
  throw new Error('expected a RowValidationError');
}

function readFails(fn: () => unknown): DataIntegrityError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(DataIntegrityError);
    return e as DataIntegrityError;
  }
  throw new Error('expected a DataIntegrityError');
}

const nullProto = (o: Record<string, string>) => createAttributes(Object.entries(o));

/** Arbitrary text that PostgreSQL can store: no NUL, no lone surrogate. */
const safeText = (max = 12) =>
  fc
    .oneof(
      fc.constantFrom(
        '__proto__',
        'constructor',
        'prototype',
        '"quoted"',
        "it's",
        'back\\slash',
        'C:\\dir\\file',
        '\u202eRTL\u202c',
        '\u05e9\u05dc\u05d5\u05dd',
        '😀👩‍👩‍👧',
        '\u{1F600}\u{10FFFF}',
        'line\nbreak\r\n',
        'tab\there',
        '\u2028\u2029',
        '%00 %27 ; DROP TABLE worlds; --',
        '\u0001\u001f\u007f',
        ' lead and trail ',
        'é',
        'e\u0301',
      ),
      fc.string({ unit: 'grapheme', maxLength: max }),
      fc
        .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: max })
        .map((codes) => String.fromCharCode(...codes)),
    )
    .map((s) => s.replaceAll('\u0000', '').replace(LONE, '\uFFFD'));
const keyText = safeText().filter((s) => s.length >= 1);
const label = safeText().filter((s) => s.length >= 1);

const attributesArb = fc
  .array(fc.tuple(safeText(8), safeText(16)), { maxLength: 5 })
  .map((entries) => createAttributes(entries));

const hexArb = (bytes: number) => fc.stringMatching(new RegExp(`^[0-9a-f]{${String(bytes * 2)}}$`));
const hash32 = hexArb(32).map((h) => `0x${h}` as const);
const address = hexArb(20).map((h) => `0x${h}` as const);
const uuidArb = fc.uuid().map((u) => u.toLowerCase());
const msArb = fc.integer({ min: 0, max: MAX_TIMESTAMP_MS });
const digits = fc
  .oneof(
    fc.constantFrom('0', '1', '9007199254740991', '9007199254740992', '9223372036854775807'),
    fc.bigInt({ min: 0n, max: 9223372036854775807n }).map((n) => n.toString()),
  )
  .filter((s) => s.length > 0);

interface GeneratedWorld {
  world: WorldInput & { revision: number; createdAt: number; datasetHash: `0x${string}` };
}

const worldArb: fc.Arbitrary<GeneratedWorld['world']> = fc
  .tuple(
    uuidArb,
    fc.uniqueArray(keyText, { minLength: 1, maxLength: 6 }),
    fc.uniqueArray(keyText, { maxLength: 4 }),
    fc.array(fc.tuple(label, label, attributesArb, fc.nat(100), fc.nat(100)), {
      minLength: 6,
      maxLength: 6,
    }),
    fc.tuple(label, fc.option(safeText(30), { nil: undefined }), label, fc.boolean()),
    fc.array(safeText(), { maxLength: 4 }),
    hash32,
    msArb,
    fc.integer({ min: 1, max: 2147483647 }),
  )
  .map(
    ([
      id,
      keys,
      relKeys,
      filler,
      [name, description, sourceLabel, isSynthetic],
      flowTypes,
      datasetHash,
      createdAt,
      revision,
    ]) => {
      const at = (i: number) => head(filler.slice(i % filler.length));
      const entities: Entity[] = keys.map((key, i) => {
        const f = at(i);
        const e: Entity = { key, type: f[0], typeLabel: f[1], name: f[0], attributes: f[2] };
        return i % 2 === 0 && description !== undefined ? { ...e, description } : e;
      });
      const relationships: Relationship[] = relKeys.map((key, i) => {
        const f = at(i);
        return {
          key,
          type: f[1],
          typeLabel: f[0],
          source: head(keys.slice(f[3] % keys.length)),
          destination: head(keys.slice(f[4] % keys.length)),
          attributes: f[2],
        };
      });
      return {
        id,
        name,
        ...(description === undefined ? {} : { description }),
        sourceLabel,
        isSynthetic,
        schemaVersion: 1 as const,
        flowTypes,
        entities,
        relationships,
        datasetHash,
        createdAt,
        revision,
      };
    },
  );

/** What the server stores after `toRows` and the completion update. */
function stored(world: WorldInput & { revision?: number }): StoredWorldRows {
  const r = toRows(world);
  return {
    world: {
      ...r.world,
      ...r.completion,
      user_id: USER,
      revision: world.revision ?? 2,
      created_at: r.world.created_at ?? '2026-01-01T00:00:00.000000+00:00',
      updated_at: '2026-01-01T00:00:00+00:00',
    },
    entities: r.entities.map((e) => ({ ...e, user_id: USER })),
    relationships: r.relationships.map((x) => ({ ...x, user_id: USER })),
  };
}

function completeWorld(overrides: Partial<WorldInput> = {}): WorldInput {
  return { ...makeWorld({ id: WORLD }), datasetHash: HASH as `0x${string}`, ...overrides };
}

// ---- round trips ---------------------------------------------------------------------------

describe('round trips (R-3.2 AC4)', () => {
  it('fromRows(toRows(world)) equals the world, for hostile strings', () => {
    fc.assert(
      fc.property(worldArb, (world) => {
        const back = fromRows(stored(world), { userId: USER });
        expect(deepEqual(back, world)).toBe(true);
        for (const e of back.entities) expect(Object.getPrototypeOf(e.attributes)).toBeNull();
        for (const r of back.relationships) expect(Object.getPrototypeOf(r.attributes)).toBeNull();
      }),
      { numRuns: 300 },
    );
  });

  it('the summary of a stored world row matches the world', () => {
    fc.assert(
      fc.property(worldArb, (world) => {
        const s = worldSummaryFromRow(stored(world).world, { userId: USER });
        const { entities, relationships, ...rest } = world;
        expect(
          deepEqual(s, {
            ...rest,
            entityCount: entities.length,
            relationshipCount: relationships.length,
          }),
        ).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('keeps an own "__proto__" attribute key as data and pollutes nothing', () => {
    const attributes = JSON.parse('{"__proto__":"x","constructor":"y","a":"b"}') as Record<
      string,
      string
    >;
    const base = completeWorld();
    const first = head(base.entities);
    const world: WorldInput = {
      ...base,
      entities: [{ ...first, attributes }, ...base.entities.slice(1)],
    };
    const rows = toRows(world);
    expect(Object.keys(rows.entities[0]?.attributes ?? {}).sort()).toEqual([
      '__proto__',
      'a',
      'constructor',
    ]);
    const back = fromRows(stored(world), { userId: USER });
    const got = back.entities[0]?.attributes ?? {};
    expect(Object.getOwnPropertyDescriptor(got, '__proto__')?.value).toBe('x');
    expect(Object.getPrototypeOf(got)).toBeNull();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('round-trips entities and relationships one by one', () => {
    fc.assert(
      fc.property(
        attributesArb,
        keyText,
        label,
        safeText(30),
        (attributes, key, type, description) => {
          const e: Entity = { key, type, typeLabel: type, name: type, description, attributes };
          const row = { ...entityToRow(WORLD, e), user_id: USER };
          expect(deepEqual(entityFromRow(row, WORLD, { userId: USER }), e)).toBe(true);
          const r: Relationship = {
            key,
            type,
            typeLabel: type,
            source: key,
            destination: key,
            attributes,
          };
          const rrow = { ...relationshipToRow(WORLD, r), user_id: USER };
          expect(deepEqual(relationshipFromRow(rrow, WORLD, { userId: USER }), r)).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('round-trips layouts, writing -0 as 0', () => {
    const finite = fc.double({ noNaN: true, noDefaultInfinity: true });
    const positions = fc
      .array(fc.tuple(keyText, finite, finite), { maxLength: 8 })
      .map((list) => Object.fromEntries(list.map(([k, x, y]) => [k, [x, y] as const])));
    fc.assert(
      fc.property(positions, fc.integer({ min: 2, max: 1000 }), (p, revision) => {
        const row = layoutToRow(WORLD, p);
        const layout = layoutFromRow(
          {
            ...row,
            user_id: USER,
            revision,
            previous_positions: row.positions,
            previous_revision: revision - 1,
          },
          { userId: USER },
        );
        const expected = Object.fromEntries(
          Object.entries(p).map(([k, [x, y]]) => [k, [x + 0, y + 0]]),
        );
        expect(deepEqual(layout.positions, expected)).toBe(true);
        expect(deepEqual(layout.previous, { positions: expected, revision: revision - 1 })).toBe(
          true,
        );
        expect(layout.revision).toBe(revision);
        for (const pair of Object.values(layout.positions)) {
          expect(Object.is(pair[0], -0) || Object.is(pair[1], -0)).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('round-trips scenarios', () => {
    const scenarioArb = fc
      .tuple(
        uuidArb,
        uuidArb,
        label,
        fc.array(keyText, { maxLength: 5 }),
        fc.array(safeText(), { maxLength: 3 }),
        fc.integer({ min: 1, max: 1000 }),
      )
      .map(([id, worldId, name, keys, flowTypes, revision]): Scenario => ({
        id,
        worldId,
        name,
        changes: keys.map((entityKey) => ({ kind: 'set_state', entityKey, state: 'offline' })),
        flowTypes,
        revision,
      }));
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const { revision, ...input } = sc;
        const row = { ...scenarioToRow(input), user_id: USER, revision };
        expect(deepEqual(scenarioFromRow(row, { userId: USER }), sc)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('round-trips events with their transactions and checks', () => {
    const eventArb = fc
      .tuple(
        uuidArb,
        fc.option(uuidArb, { nil: null }),
        fc.option(keyText, { nil: undefined }),
        fc.constantFrom('scenario_report', 'entity_state_change', 'dataset_snapshot' as const),
        safeText(60).filter((s) => s.length > 0),
        hash32,
        hash32,
        msArb,
      )
      .map(([id, worldId, entityKey, type, canonicalJson, salt, eventHash, createdAt]) => ({
        input: {
          id,
          type,
          worldId,
          ...(entityKey === undefined ? {} : { entityKey }),
          schemaVersion: 1,
          canonicalJson,
          salt,
          eventHash,
        } satisfies NewProvenanceEvent,
        createdAt,
      }));
    const txArb = fc
      .tuple(
        uuidArb,
        hash32,
        address,
        address,
        msArb,
        fc.constantFrom('success', 'reverted', 'dropped'),
        digits,
        fc.boolean(),
      )
      .map(
        ([
          id,
          txHash,
          contract,
          submitter,
          submittedAt,
          receipt,
          blockNumber,
          restored,
        ]): AnchorTx => ({
          id,
          txHash,
          chainId: 84532,
          contract,
          submitter,
          submittedAt,
          // A restored transaction is always pending (core validateAnchorTx, anchorTxToRows).
          receipt: restored ? 'pending' : receipt,
          ...(restored ? { restored: true } : { blockNumber }),
        }),
      );
    const checkArb = fc
      .tuple(
        uuidArb,
        msArb,
        address,
        address,
        digits,
        fc.constantFrom('match', 'mismatch', 'not_found'),
        fc.option(digits, { nil: undefined }),
        fc.boolean(),
      )
      .map(
        ([
          id,
          checkedAt,
          contract,
          submitter,
          blockNumber,
          result,
          onchainTimestamp,
          restored,
        ]): VerificationCheck => ({
          id,
          checkedAt,
          chainId: 84532,
          contract,
          submitter,
          blockNumber,
          result,
          ...(onchainTimestamp === undefined ? {} : { onchainTimestamp }),
          restored,
        }),
      );
    fc.assert(
      fc.property(
        eventArb,
        fc.array(txArb, { maxLength: 3 }),
        fc.array(checkArb, { maxLength: 3 }),
        ({ input, createdAt }, txs, checks) => {
          const eventRow = {
            ...eventToRow(input),
            user_id: USER,
            created_at: new Date(createdAt).toISOString(),
          };
          const txRows = txs.map((tx) => {
            const { insert, settle } = anchorTxToRows(eventRow.id, tx);
            return {
              ...insert,
              ...settle,
              confirmed_at: null,
              block_number: settle?.block_number ?? null,
              user_id: USER,
            };
          });
          const checkRows = checks.map((c) => ({
            ...verificationToRow(eventRow.id, c),
            user_id: USER,
            onchain_timestamp: c.onchainTimestamp ?? null,
          }));
          const back = eventFromRows(eventRow, txRows, checkRows, { userId: USER });
          const expected = { ...input, createdAt, transactions: txs, verifications: checks };
          expect(deepEqual(back, expected)).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('stores an absent `restored` on a check as false, and on a transaction as absent', () => {
    const check: VerificationCheck = {
      id: WORLD,
      checkedAt: 5,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      blockNumber: '1',
      result: 'match',
    };
    const row = { ...verificationToRow(OTHER, check), user_id: USER };
    expect(row.restored).toBe(false);
    expect(verificationFromRow(row, { userId: USER }).restored).toBe(false);
    const tx: AnchorTx = {
      id: WORLD,
      txHash: HASH as `0x${string}`,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      submittedAt: 5,
      receipt: 'pending',
      restored: false,
    };
    const { insert } = anchorTxToRows(OTHER, tx);
    expect(insert.restored).toBe(false);
    const back = anchorTxFromRow(
      { ...insert, user_id: USER, block_number: null },
      { userId: USER },
    );
    expect('restored' in back).toBe(false);
  });
});

// ---- the TS to SQL decisions ---------------------------------------------------------------

describe('column decisions', () => {
  it('writes a world as an uploading row with declared counts, and the completion separately', () => {
    const rows = toRows(completeWorld());
    expect(rows.world).toMatchObject({
      import_status: 'uploading',
      entity_count: 3,
      relationship_count: 2,
      schema_version: 1,
    });
    expect('dataset_hash' in rows.world).toBe(false);
    expect('user_id' in rows.world).toBe(false);
    expect(rows.completion).toEqual({
      import_status: 'complete',
      dataset_hash: HASH,
      entity_count: 3,
      relationship_count: 2,
    });
    expect(toRows({ ...completeWorld(), datasetHash: undefined }).completion).toBeUndefined();
  });

  it('writes revision and created_at only when the input has them', () => {
    expect('revision' in toRows(completeWorld()).world).toBe(false);
    const withServer = toRows({ ...completeWorld(), revision: 4, createdAt: 1700000000123 });
    expect(withServer.world).toMatchObject({ revision: 4, created_at: '2023-11-14T22:13:20.123Z' });
  });

  it('maps timestamps exactly to the millisecond, from every offset and fraction', () => {
    const read = (created_at: string) =>
      worldSummaryFromRow(
        { ...(stored(completeWorld()).world as object), created_at },
        { userId: USER },
      ).createdAt;
    expect(read('2026-01-02T03:04:05.123456+00:00')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5, 123));
    expect(read('2026-01-02T03:04:05.1+00:00')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5, 100));
    expect(read('2026-01-02T03:04:05+00:00')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(read('2026-01-02T03:04:05Z')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(read('2026-01-02 05:04:05+02')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(read('2026-01-02T01:34:05-01:30')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(read('1970-01-01T00:00:00Z')).toBe(0);
    expect(read('2024-02-29T00:00:00Z')).toBe(Date.UTC(2024, 1, 29));
  });

  it('rejects invalid, ambiguous and out-of-range timestamps on read', () => {
    const read = (created_at: unknown) =>
      readFails(() =>
        worldSummaryFromRow(
          { ...(stored(completeWorld()).world as object), created_at },
          { userId: USER },
        ),
      );
    for (const bad of [
      '2026-02-30T00:00:00Z',
      '2025-02-29T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-01-32T00:00:00Z',
      '2026-01-01T24:00:00Z',
      '2026-01-01T00:60:00Z',
      '2026-01-01T00:00:60Z',
      '2026-01-01T00:00:00',
      '2026-01-01',
      'yesterday',
      '',
      '2026-01-01T00:00:00+24:00',
    ]) {
      expect(read(bad).column).toBe('created_at');
    }
    expect(read('1969-12-31T23:59:59Z').reason).toBe('out_of_range');
    expect(read(1700000000000).reason).toBe('wrong_type');
    expect(read(null).reason).toBe('wrong_type');
  });

  it('writes only whole-millisecond instants from 1970 to 9999', () => {
    const tx = (submittedAt: number): AnchorTx => ({
      id: WORLD,
      txHash: HASH as `0x${string}`,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      submittedAt,
      receipt: 'pending',
    });
    expect(anchorTxToRows(OTHER, tx(0)).insert.submitted_at).toBe('1970-01-01T00:00:00.000Z');
    expect(anchorTxToRows(OTHER, tx(MAX_TIMESTAMP_MS)).insert.submitted_at).toBe(
      '9999-12-31T23:59:59.999Z',
    );
    for (const bad of [-1, MAX_TIMESTAMP_MS + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(writeFails(() => anchorTxToRows(OTHER, tx(bad))).column).toBe('submitted_at');
    }
  });

  it('keeps bigint values as decimal strings and refuses anything that could round', () => {
    const check = (blockNumber: string): VerificationCheck => ({
      id: WORLD,
      checkedAt: 1,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      blockNumber,
      result: 'match',
    });
    for (const ok of ['0', '1', '9007199254740993', '9223372036854775807']) {
      expect(verificationToRow(OTHER, check(ok)).block_number).toBe(ok);
    }
    for (const bad of [
      '',
      '-1',
      '+1',
      '007',
      '1.5',
      '1e3',
      ' 1',
      '0x10',
      '9223372036854775808',
      '99999999999999999999',
    ]) {
      expect(writeFails(() => verificationToRow(OTHER, check(bad))).column).toBe('block_number');
    }
    const base = { ...verificationToRow(OTHER, check('1')), user_id: USER };
    const read = (block_number: unknown) =>
      verificationFromRow({ ...base, block_number }, { userId: USER }).blockNumber;
    expect(read('9007199254740993')).toBe('9007199254740993');
    expect(read(42)).toBe('42');
    expect(read(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
    for (const bad of [
      Number.MAX_SAFE_INTEGER + 1,
      1.5,
      -1,
      1e21,
      Number.NaN,
      '007',
      '-1',
      '',
      null,
      true,
      {},
    ]) {
      expect(readFails(() => read(bad)).column).toBe('block_number');
    }
  });

  it('requires lower-case addresses and hashes on write and on read, and never normalizes', () => {
    const tx: AnchorTx = {
      id: WORLD,
      txHash: HASH as `0x${string}`,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      submittedAt: 1,
      receipt: 'pending',
    };
    const badAddresses = [
      `0x${'A'.repeat(40)}`,
      `0X${'a'.repeat(40)}`,
      ADDRESS.slice(2),
      `0x${'a'.repeat(39)}`,
      `0x${'a'.repeat(41)}`,
      `0x${'g'.repeat(40)}`,
      '',
    ];
    for (const bad of badAddresses) {
      expect(
        writeFails(() => anchorTxToRows(OTHER, { ...tx, contract: bad as `0x${string}` })).column,
      ).toBe('contract_address');
      expect(
        writeFails(() => anchorTxToRows(OTHER, { ...tx, submitter: bad as `0x${string}` })).column,
      ).toBe('submitter_address');
    }
    const { insert } = anchorTxToRows(OTHER, tx);
    const row = { ...insert, user_id: USER, block_number: null };
    for (const bad of badAddresses) {
      expect(
        readFails(() => anchorTxFromRow({ ...row, contract_address: bad }, { userId: USER }))
          .column,
      ).toBe('contract_address');
      expect(
        readFails(() => anchorTxFromRow({ ...row, tx_hash: bad }, { userId: USER })).column,
      ).toBe('tx_hash');
    }
    expect(
      readFails(() => anchorTxFromRow({ ...row, tx_hash: `0x${'A'.repeat(64)}` }, { userId: USER }))
        .reason,
    ).toBe('bad_format');
  });

  it('settles a terminal transaction in a second step, because the insert policy needs pending', () => {
    const tx: AnchorTx = {
      id: WORLD,
      txHash: HASH as `0x${string}`,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      submittedAt: 1,
      receipt: 'success',
      blockNumber: '77',
    };
    const rows = anchorTxToRows(OTHER, tx);
    expect(rows.insert.receipt).toBe('pending');
    expect(rows.settle).toEqual({ receipt: 'success', block_number: '77' });
    expect(writeFails(() => anchorTxToRows(OTHER, { ...tx, receipt: 'pending' })).column).toBe(
      'block_number',
    );
    expect(receiptUpdateToRow({ receipt: 'dropped' })).toEqual({ receipt: 'dropped' });
    expect(writeFails(() => receiptUpdateToRow({ receipt: 'pending' as never })).column).toBe(
      'receipt',
    );
  });

  it('rejects a restored transaction with a terminal receipt and accepts it pending', () => {
    const tx: AnchorTx = {
      id: WORLD,
      txHash: HASH as `0x${string}`,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      submittedAt: 1,
      receipt: 'pending',
      restored: true,
    };
    for (const receipt of ['success', 'reverted', 'dropped'] as const) {
      const e = writeFails(() => anchorTxToRows(OTHER, { ...tx, receipt, blockNumber: '5' }));
      expect([e.table, e.column, e.reason]).toEqual([
        'anchor_transactions',
        'receipt',
        'invalid_value',
      ]);
      expect(writeFails(() => anchorTxToRows(OTHER, { ...tx, receipt })).column).toBe('receipt');
    }
    const rows = anchorTxToRows(OTHER, tx);
    expect(rows.insert).toMatchObject({ receipt: 'pending', restored: true });
    expect(rows.settle).toBeUndefined();
  });

  it('rejects text that PostgreSQL cannot store, before any request', () => {
    const base = makeWorld({ id: WORLD });
    const first = head(base.entities);
    const cases: [string, () => unknown, string][] = [
      ['NUL in name', () => toRows({ ...base, name: 'a\u0000b' }), 'nul_character'],
      [
        'NUL in an attribute key',
        () => entityToRow(WORLD, { ...first, attributes: nullProto({ 'k\u0000': 'v' }) }),
        'nul_character',
      ],
      [
        'NUL in an attribute value',
        () => entityToRow(WORLD, { ...first, attributes: nullProto({ k: '\u0000' }) }),
        'nul_character',
      ],
      [
        'NUL in a flow type',
        () => toRows({ ...base, flowTypes: ['ok', '\u0000'] }),
        'nul_character',
      ],
      [
        'lone high surrogate in a key',
        () => entityToRow(WORLD, { ...first, key: 'a\ud800' }),
        'lone_surrogate',
      ],
      [
        'lone low surrogate in a type',
        () => entityToRow(WORLD, { ...first, type: '\udc00b' }),
        'lone_surrogate',
      ],
      [
        'reversed pair',
        () => entityToRow(WORLD, { ...first, name: '\ude00\ud83d' }),
        'lone_surrogate',
      ],
      [
        'lone surrogate in an attribute',
        () => entityToRow(WORLD, { ...first, attributes: nullProto({ k: 'x\ud83d' }) }),
        'lone_surrogate',
      ],
      [
        'NUL in canonical json',
        () => eventToRow({ ...eventInput(), canonicalJson: '{"a":"\u0000"}' }),
        'nul_character',
      ],
      ['NUL in a layout key', () => layoutToRow(WORLD, { 'a\u0000': [1, 2] }), 'nul_character'],
      [
        'NUL in a scenario change key',
        () =>
          scenarioToRow({
            id: WORLD,
            worldId: OTHER,
            name: 'n',
            changes: [{ kind: 'set_state', entityKey: '\u0000', state: 'offline' }],
            flowTypes: [],
          }),
        'nul_character',
      ],
    ];
    for (const [, fn, reason] of cases) {
      const e = writeFails(fn);
      expect(e.reason).toBe(reason as RowIssueReason);
      expect(e.message).toBe('The data cannot be stored as submitted.');
    }
    // A well-formed astral pair is fine, and so is every other control character.
    expect(entityToRow(WORLD, { ...first, name: '😀 \u0001\u001f\u007f\u2028' }).name).toBe(
      '😀 \u0001\u001f\u007f\u2028',
    );
  });
});

function eventInput(): NewProvenanceEvent {
  return {
    id: WORLD,
    type: 'scenario_report',
    worldId: null,
    schemaVersion: 1,
    canonicalJson: '{"n":1}',
    salt: HASH as `0x${string}`,
    eventHash: HASH as `0x${string}`,
  };
}

// ---- boundaries -----------------------------------------------------------------------------

describe('length boundaries (SQL CHECKs)', () => {
  const base = makeWorld({ id: WORLD });
  const entity = head(base.entities);

  it('entity and relationship keys: 200 code points are stored, 201 are not', () => {
    expect(entityToRow(WORLD, { ...entity, key: 'k'.repeat(200) }).key).toHaveLength(200);
    expect(writeFails(() => entityToRow(WORLD, { ...entity, key: 'k'.repeat(201) })).reason).toBe(
      'too_long',
    );
    expect(writeFails(() => entityToRow(WORLD, { ...entity, key: '' })).reason).toBe('too_short');
    // char_length counts characters, not UTF-16 units: 200 emoji are 400 units and still fit.
    const emoji200 = '😀'.repeat(200);
    expect(entityToRow(WORLD, { ...entity, key: emoji200 }).key).toBe(emoji200);
    expect(writeFails(() => entityToRow(WORLD, { ...entity, key: '😀'.repeat(201) })).reason).toBe(
      'too_long',
    );
    const rel = head(base.relationships);
    expect(relationshipToRow(WORLD, { ...rel, key: 'r'.repeat(200) }).key).toHaveLength(200);
    expect(
      writeFails(() => relationshipToRow(WORLD, { ...rel, key: 'r'.repeat(201) })).reason,
    ).toBe('too_long');
    expect(
      writeFails(() => relationshipToRow(WORLD, { ...rel, source: 's'.repeat(201) })).column,
    ).toBe('source_key');
    expect(
      writeFails(() => relationshipToRow(WORLD, { ...rel, destination: 'd'.repeat(201) })).column,
    ).toBe('destination_key');
  });

  it('entity type, label and name allow 1,000; description allows 1,000 (core allows 2,000)', () => {
    for (const f of ['type', 'typeLabel', 'name'] as const) {
      expect(entityToRow(WORLD, { ...entity, [f]: 'x'.repeat(1000) })).toBeDefined();
      expect(
        writeFails(() => entityToRow(WORLD, { ...entity, [f]: 'x'.repeat(1001) })).reason,
      ).toBe('too_long');
    }
    expect(
      entityToRow(WORLD, { ...entity, description: 'd'.repeat(1000) }).description,
    ).toHaveLength(1000);
    expect(
      writeFails(() => entityToRow(WORLD, { ...entity, description: 'd'.repeat(1001) })).column,
    ).toBe('description');
  });

  it('world name 120/121, description 2000/2001, source label 200/201', () => {
    expect(toRows({ ...base, name: 'n'.repeat(120) }).world.name).toHaveLength(120);
    expect(writeFails(() => toRows({ ...base, name: 'n'.repeat(121) })).column).toBe('name');
    expect(toRows({ ...base, description: 'd'.repeat(2000) }).world.description).toHaveLength(2000);
    expect(writeFails(() => toRows({ ...base, description: 'd'.repeat(2001) })).column).toBe(
      'description',
    );
    expect(toRows({ ...base, sourceLabel: 's'.repeat(200) })).toBeDefined();
    expect(writeFails(() => toRows({ ...base, sourceLabel: 's'.repeat(201) })).column).toBe(
      'source_label',
    );
    expect(writeFails(() => toRows({ ...base, name: '' })).reason).toBe('too_short');
    expect(toRows({ ...base, description: '' }).world.description).toBe('');
    expect(worldPatchToRow({ description: null })).toEqual({ description: null });
    expect(writeFails(() => worldPatchToRow({ name: 'n'.repeat(121) })).column).toBe('name');
  });

  it('scenario name 120/121 and change entity key 200/201', () => {
    const sc = { id: WORLD, worldId: OTHER, name: 'n', changes: [], flowTypes: [] };
    expect(scenarioToRow({ ...sc, name: 'n'.repeat(120) }).name).toHaveLength(120);
    expect(writeFails(() => scenarioToRow({ ...sc, name: 'n'.repeat(121) })).column).toBe('name');
    const change = (entityKey: string) => ({
      ...sc,
      changes: [{ kind: 'set_state' as const, entityKey, state: 'offline' as const }],
    });
    expect(scenarioToRow(change('k'.repeat(200)))).toBeDefined();
    expect(writeFails(() => scenarioToRow(change('k'.repeat(201)))).column).toBe('changes');
    expect(writeFails(() => scenarioPatchToRow({ name: '' })).reason).toBe('too_short');
  });

  it('attribute maps stop at the jsonb text size of the CHECK (8,592 bytes)', () => {
    // {"a": "<n x>"} is 10 bytes plus the value.
    const value = (n: number) =>
      entityToRow(WORLD, { ...entity, attributes: nullProto({ a: 'x'.repeat(n) }) });
    expect(value(8583)).toBeDefined();
    expect(writeFails(() => value(8584)).reason).toBe('size_limit');
    // Multi-byte text counts in UTF-8 bytes and escapes count as written by jsonb.
    expect(
      entityToRow(WORLD, { ...entity, attributes: nullProto({ a: '€'.repeat(2861) }) }),
    ).toBeDefined();
    expect(
      writeFails(() =>
        entityToRow(WORLD, { ...entity, attributes: nullProto({ a: '€'.repeat(2862) }) }),
      ).reason,
    ).toBe('size_limit');
    expect(
      entityToRow(WORLD, { ...entity, attributes: nullProto({ a: '\n'.repeat(4291) }) }),
    ).toBeDefined();
    expect(
      writeFails(() =>
        entityToRow(WORLD, { ...entity, attributes: nullProto({ a: '\n'.repeat(4292) }) }),
      ).reason,
    ).toBe('size_limit');
  });

  it('canonical json: at most 1 MiB in UTF-8 bytes, at least one character', () => {
    const e = (canonicalJson: string) => eventToRow({ ...eventInput(), canonicalJson });
    expect(e('a'.repeat(1048576)).canonical_json).toHaveLength(1048576);
    expect(writeFails(() => e('a'.repeat(1048577))).reason).toBe('size_limit');
    expect(writeFails(() => e('€'.repeat(349526))).reason).toBe('size_limit'); // 1,048,578 bytes
    expect(e('€'.repeat(349525))).toBeDefined(); // 1,048,575 bytes
    expect(writeFails(() => e('')).reason).toBe('too_short');
  });

  it('keeps canonical json byte for byte, whitespace and key order included', () => {
    const text = '{\n  "b": 1,\r\n\t"a": "\\u00e9 \u{1F600}"  }\n';
    const row = {
      ...eventToRow({ ...eventInput(), canonicalJson: text }),
      user_id: USER,
      created_at: '2026-01-01T00:00:00Z',
    };
    expect(eventFromRows(row, [], [], { userId: USER }).canonicalJson).toBe(text);
  });

  it('event salt and hash are 32-byte lower-case hex (the SQL CHECK, not just "hex")', () => {
    expect(
      writeFails(() => eventToRow({ ...eventInput(), salt: `0x${'11'.repeat(16)}` })).column,
    ).toBe('salt');
    expect(writeFails(() => eventToRow({ ...eventInput(), salt: 'nothex' as never })).column).toBe(
      'salt',
    );
    expect(
      writeFails(() => eventToRow({ ...eventInput(), eventHash: `0x${'AB'.repeat(32)}` })).column,
    ).toBe('event_hash');
  });

  it('layout positions: finite numbers only, and the 512 KiB jsonb bound', () => {
    expect(writeFails(() => layoutToRow(WORLD, { a: [Number.NaN, 1] })).reason).toBe(
      'invalid_value',
    );
    expect(writeFails(() => layoutToRow(WORLD, { a: [1, Number.POSITIVE_INFINITY] })).reason).toBe(
      'invalid_value',
    );
    expect(writeFails(() => layoutToRow(WORLD, { a: [1] as never })).reason).toBe('wrong_type');
    expect(writeFails(() => layoutToRow(WORLD, { '': [1, 2] })).reason).toBe('too_short');
    const many: Record<string, readonly [number, number]> = {};
    for (let i = 0; i < 20000; i++)
      many[`entity-key-${String(i).padStart(6, '0')}`] = [123456.789, -98765.4321];
    expect(writeFails(() => layoutToRow(WORLD, many)).reason).toBe('size_limit');
  });
});

// ---- fromRows rejects malformed rows -----------------------------------------------------

describe('fromRows rejects malformed rows with DataIntegrityError (R-19.3 AC3)', () => {
  const SECRET = 'SECRET-VALUE-9f3a';
  const good = () => stored(completeWorld());
  const mutate = (
    rows: StoredWorldRows,
    table: 'world' | 'entities' | 'relationships',
    change: Record<string, unknown>,
    index = 0,
  ): StoredWorldRows => {
    if (table === 'world') return { ...rows, world: { ...(rows.world as object), ...change } };
    const list = [...rows[table]];
    list[index] = { ...(list[index] as object), ...change };
    return { ...rows, [table]: list };
  };
  const drop = (
    rows: StoredWorldRows,
    table: 'world' | 'entities' | 'relationships',
    column: string,
  ): StoredWorldRows => {
    const clone = (r: unknown) =>
      Object.fromEntries(Object.entries(r as object).filter(([k]) => k !== column));
    if (table === 'world') return { ...rows, world: clone(rows.world) };
    return { ...rows, [table]: rows[table].map((r, i) => (i === 0 ? clone(r) : r)) };
  };

  it('accepts the good rows', () => {
    expect(fromRows(good(), { userId: USER }).entities).toHaveLength(3);
  });

  const worldCases: [string, unknown, RowIssueReason][] = [
    ['id', 'not-a-uuid', 'bad_format'],
    ['id', 7, 'wrong_type'],
    ['user_id', 'nope', 'bad_format'],
    ['user_id', OTHER, 'mismatch'],
    ['name', '', 'too_short'],
    ['name', 'n'.repeat(121), 'too_long'],
    ['name', 5, 'wrong_type'],
    ['name', null, 'wrong_type'],
    ['name', 'a\u0000', 'nul_character'],
    ['description', 'd'.repeat(2001), 'too_long'],
    ['description', 5, 'wrong_type'],
    ['source_label', '', 'too_short'],
    ['is_synthetic', 'true', 'wrong_type'],
    ['schema_version', 2, 'invalid_value'],
    ['schema_version', '1', 'invalid_value'],
    ['flow_types', 'goods', 'wrong_type'],
    ['flow_types', ['a', 1], 'wrong_type'],
    ['flow_types', ['a', null], 'wrong_type'],
    ['entity_count', -1, 'out_of_range'],
    ['entity_count', 1.5, 'wrong_type'],
    ['entity_count', 4, 'mismatch'],
    ['relationship_count', 0, 'mismatch'],
    ['import_status', 'uploading', 'incomplete_import'],
    ['import_status', 'done', 'invalid_value'],
    ['dataset_hash', null, 'wrong_type'],
    ['dataset_hash', `0x${'AB'.repeat(32)}`, 'bad_format'],
    ['dataset_hash', HASH.slice(2), 'bad_format'],
    ['dataset_hash', `0x${'ab'.repeat(31)}`, 'bad_format'],
    ['revision', 0, 'out_of_range'],
    ['revision', '2', 'wrong_type'],
    ['created_at', 'not a date', 'bad_format'],
    ['created_at', 1700000000000, 'wrong_type'],
  ];
  for (const [column, value, reason] of worldCases) {
    it(`worlds.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() =>
        fromRows(mutate(good(), 'world', { [column]: value }), { userId: USER }),
      );
      expect(e).toMatchObject({ table: 'worlds', column, reason });
    });
  }

  it('rejects a missing column in every table', () => {
    for (const col of [
      'id',
      'user_id',
      'name',
      'description',
      'source_label',
      'is_synthetic',
      'schema_version',
      'flow_types',
      'entity_count',
      'relationship_count',
      'import_status',
      'dataset_hash',
      'revision',
      'created_at',
    ]) {
      expect(readFails(() => fromRows(drop(good(), 'world', col), { userId: USER }))).toMatchObject(
        { table: 'worlds', column: col, reason: 'missing' },
      );
    }
    for (const col of [
      'world_id',
      'user_id',
      'key',
      'type',
      'type_label',
      'name',
      'description',
      'attributes',
    ]) {
      expect(
        readFails(() => fromRows(drop(good(), 'entities', col), { userId: USER })),
      ).toMatchObject({ table: 'entities', column: col, reason: 'missing' });
    }
    for (const col of [
      'world_id',
      'user_id',
      'key',
      'source_key',
      'destination_key',
      'type',
      'type_label',
      'attributes',
    ]) {
      expect(
        readFails(() => fromRows(drop(good(), 'relationships', col), { userId: USER })),
      ).toMatchObject({ table: 'relationships', column: col, reason: 'missing' });
    }
  });

  const entityCases: [string, unknown, RowIssueReason][] = [
    ['key', '', 'too_short'],
    ['key', 'k'.repeat(201), 'too_long'],
    ['key', 7, 'wrong_type'],
    ['type', 't'.repeat(1001), 'too_long'],
    ['type_label', '', 'too_short'],
    ['name', null, 'wrong_type'],
    ['description', 'd'.repeat(1001), 'too_long'],
    ['attributes', 'text', 'wrong_type'],
    ['attributes', null, 'wrong_type'],
    ['attributes', ['a'], 'wrong_type'],
    ['attributes', { a: 1 }, 'wrong_type'],
    ['attributes', { a: null }, 'wrong_type'],
    ['attributes', { a: { b: 'c' } }, 'wrong_type'],
    ['attributes', { a: ['b'] }, 'wrong_type'],
    ['attributes', { a: 'x'.repeat(9000) }, 'size_limit'],
    ['world_id', OTHER, 'mismatch'],
    ['world_id', 'x', 'bad_format'],
    ['user_id', OTHER, 'mismatch'],
  ];
  for (const [column, value, reason] of entityCases) {
    it(`entities.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() =>
        fromRows(mutate(good(), 'entities', { [column]: value }), { userId: USER }),
      );
      expect(e).toMatchObject({ table: 'entities', column, reason });
    });
  }

  const relationshipCases: [string, unknown, RowIssueReason][] = [
    ['key', 'k'.repeat(201), 'too_long'],
    ['source_key', 'zzz', 'unknown_reference'],
    ['destination_key', 'zzz', 'unknown_reference'],
    ['source_key', '', 'too_short'],
    ['type', 5, 'wrong_type'],
    ['attributes', { a: 1 }, 'wrong_type'],
    ['world_id', OTHER, 'mismatch'],
  ];
  for (const [column, value, reason] of relationshipCases) {
    it(`relationships.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() =>
        fromRows(mutate(good(), 'relationships', { [column]: value }), { userId: USER }),
      );
      expect(e).toMatchObject({ table: 'relationships', column, reason });
    });
  }

  it('rejects duplicate keys, a relationship key that repeats, and non-object rows', () => {
    const rows = good();
    const dup: StoredWorldRows = {
      ...rows,
      entities: [rows.entities[0], rows.entities[0], rows.entities[2]],
    };
    expect(readFails(() => fromRows(dup, { userId: USER }))).toMatchObject({
      table: 'entities',
      column: 'key',
      reason: 'duplicate',
    });
    const dupRel: StoredWorldRows = {
      ...rows,
      relationships: [rows.relationships[0], rows.relationships[0]],
    };
    expect(readFails(() => fromRows(dupRel, { userId: USER }))).toMatchObject({
      table: 'relationships',
      reason: 'duplicate',
    });
    for (const bad of [null, undefined, 'row', 5, [], true]) {
      expect(readFails(() => fromRows({ ...rows, world: bad }, { userId: USER })).column).toBe(
        'row',
      );
      expect(
        readFails(() => fromRows({ ...rows, entities: [bad, bad, bad] }, { userId: USER })).column,
      ).toBe('row');
    }
  });

  it('reads own data properties only, so an inherited column is not a column', () => {
    const rows = good();
    const inherited = Object.create({ name: 'inherited' }) as Record<string, unknown>;
    for (const [k, v] of Object.entries(rows.world as object)) if (k !== 'name') inherited[k] = v;
    expect(readFails(() => fromRows({ ...rows, world: inherited }, { userId: USER })).column).toBe(
      'name',
    );
  });

  it('checks ownership only when an owner is given, and always requires a user_id', () => {
    const rows = good();
    expect(fromRows(rows).id).toBe(WORLD);
    expect(readFails(() => fromRows(rows, { userId: OTHER })).reason).toBe('mismatch');
  });

  it('never repeats a value, an id, SQL or a server message in an error', () => {
    const attempts: unknown[] = [];
    for (const [table, columns] of [
      [
        'world',
        [
          'name',
          'description',
          'source_label',
          'flow_types',
          'dataset_hash',
          'created_at',
          'import_status',
        ],
      ],
      ['entities', ['key', 'type', 'name', 'attributes', 'world_id']],
      ['relationships', ['key', 'source_key', 'attributes']],
    ] as const) {
      for (const column of columns) {
        const value =
          column === 'attributes'
            ? { a: SECRET, b: 1 }
            : column === 'flow_types'
              ? [SECRET, 1]
              : SECRET + '\u0000';
        try {
          fromRows(mutate(good(), table, { [column]: value }), { userId: USER });
          attempts.push('no error');
        } catch (e) {
          expect(e).toBeInstanceOf(DataIntegrityError);
          const text = [
            JSON.stringify(e),
            (e as Error).message,
            (e as Error).stack?.split('\n')[0],
          ].join(' ');
          expect(text).not.toContain(SECRET);
          expect((e as Error).message).toBe('Stored data failed an integrity check.');
          attempts.push('error');
        }
      }
    }
    expect(attempts.every((a) => a === 'error')).toBe(true);
  });

  const layout = {
    world_id: WORLD,
    user_id: USER,
    positions: { a: [1, 2] },
    revision: 3,
    previous_positions: { a: [0, 0] },
    previous_revision: 2,
  };
  const layoutCases: [string, unknown, RowIssueReason][] = [
    ['positions', 'x', 'wrong_type'],
    ['positions', { a: [1] }, 'wrong_type'],
    ['positions', { a: [1, '2'] }, 'wrong_type'],
    ['positions', { a: [1, null] }, 'wrong_type'],
    ['positions', { '': [1, 2] }, 'too_short'],
    ['positions', [], 'wrong_type'],
    ['revision', 0, 'out_of_range'],
    ['previous_revision', 3, 'mismatch'],
    ['previous_revision', null, 'mismatch'],
    ['previous_revision', 0, 'out_of_range'],
    ['previous_positions', null, 'mismatch'],
    ['previous_positions', 'x', 'wrong_type'],
    ['user_id', OTHER, 'mismatch'],
    ['world_id', 'nope', 'bad_format'],
  ];
  for (const [column, value, reason] of layoutCases) {
    it(`world_layouts.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() => layoutFromRow({ ...layout, [column]: value }, { userId: USER }));
      expect(e.table).toBe('world_layouts');
      expect(e.reason).toBe(reason);
    });
  }

  it('reads a layout without a previous version', () => {
    const l: StoredLayout = layoutFromRow(
      { ...layout, previous_positions: null, previous_revision: null },
      { userId: USER },
    );
    expect(l).toEqual({ worldId: WORLD, positions: { a: [1, 2] }, revision: 3 });
    expect('previous' in l).toBe(false);
  });

  const scenario = {
    id: WORLD,
    world_id: OTHER,
    user_id: USER,
    name: 'n',
    changes: [{ kind: 'set_state', entityKey: 'a', state: 'offline' }],
    flow_types: [],
    revision: 1,
  };
  const scenarioCases: [string, unknown, RowIssueReason][] = [
    ['name', '', 'too_short'],
    ['name', 'n'.repeat(121), 'too_long'],
    ['changes', {}, 'wrong_type'],
    ['changes', [{ kind: 'set_state', entityKey: 'a', state: 'online' }], 'invalid_value'],
    ['changes', [{ kind: 'toggle', entityKey: 'a', state: 'offline' }], 'invalid_value'],
    ['changes', [{ kind: 'set_state', entityKey: '', state: 'offline' }], 'too_short'],
    ['changes', [{ kind: 'set_state', entityKey: 7, state: 'offline' }], 'wrong_type'],
    ['changes', ['x'], 'wrong_type'],
    ['flow_types', null, 'wrong_type'],
    ['revision', 0, 'out_of_range'],
    ['user_id', OTHER, 'mismatch'],
    ['id', 'x', 'bad_format'],
  ];
  for (const [column, value, reason] of scenarioCases) {
    it(`scenarios.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() =>
        scenarioFromRow({ ...scenario, [column]: value }, { userId: USER }),
      );
      expect(e.table).toBe('scenarios');
      expect(e.reason).toBe(reason);
    });
  }

  const eventRow = {
    ...eventToRow(eventInput()),
    user_id: USER,
    created_at: '2026-01-01T00:00:00Z',
  };
  const txRow = {
    ...anchorTxToRows(WORLD, {
      id: OTHER,
      txHash: HASH as `0x${string}`,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      submittedAt: 1,
      receipt: 'pending',
    }).insert,
    user_id: USER,
    block_number: null,
  };
  const checkRow = {
    ...verificationToRow(WORLD, {
      id: OTHER,
      checkedAt: 1,
      chainId: 84532,
      contract: ADDRESS as `0x${string}`,
      submitter: ADDRESS as `0x${string}`,
      blockNumber: '1',
      result: 'match',
    }),
    user_id: USER,
  };

  const eventCases: [string, unknown, RowIssueReason][] = [
    ['event_type', 'other', 'invalid_value'],
    ['schema_version', 2, 'invalid_value'],
    ['canonical_json', '', 'too_short'],
    ['canonical_json', 5, 'wrong_type'],
    ['salt', `0x${'11'.repeat(16)}`, 'bad_format'],
    ['salt', `0x${'AB'.repeat(32)}`, 'bad_format'],
    ['event_hash', 'abc', 'bad_format'],
    ['world_id', 'x', 'bad_format'],
    ['entity_key', '', 'too_short'],
    ['entity_key', 'k'.repeat(201), 'too_long'],
    ['created_at', 'later', 'bad_format'],
    ['user_id', OTHER, 'mismatch'],
  ];
  for (const [column, value, reason] of eventCases) {
    it(`provenance_events.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() =>
        eventFromRows({ ...eventRow, [column]: value }, [], [], { userId: USER }),
      );
      expect(e.table).toBe('provenance_events');
      expect(e.reason).toBe(reason);
    });
  }

  const txCases: [string, unknown, RowIssueReason][] = [
    ['chain_id', 1, 'invalid_value'],
    ['receipt', 'maybe', 'invalid_value'],
    ['receipt', 'pending', 'mismatch'], // with a block number
    ['tx_hash', `0x${'a'.repeat(63)}`, 'bad_format'],
    ['contract_address', `0x${'A'.repeat(40)}`, 'bad_format'],
    ['submitter_address', `0x${'a'.repeat(41)}`, 'bad_format'],
    ['submitted_at', '2026-02-30T00:00:00Z', 'invalid_value'],
    ['restored', 'false', 'wrong_type'],
    ['restored', null, 'wrong_type'],
    ['block_number', -1, 'out_of_range'],
    ['user_id', OTHER, 'mismatch'],
    ['event_id', OTHER, 'mismatch'],
  ];
  for (const [column, value, reason] of txCases) {
    it(`anchor_transactions.${column} = ${short(value)} is rejected (${reason})`, () => {
      const extra = column === 'receipt' && value === 'pending' ? { block_number: '5' } : {};
      const row = { ...txRow, ...extra, [column]: value };
      const e = readFails(() => eventFromRows(eventRow, [row], [], { userId: USER }));
      expect(e.table === 'anchor_transactions' || e.table === 'provenance_events').toBe(true);
      expect(e.reason).toBe(reason);
    });
  }

  const checkCases: [string, unknown, RowIssueReason][] = [
    ['result', 'maybe', 'invalid_value'],
    ['chain_id', 5, 'invalid_value'],
    ['block_number', null, 'wrong_type'],
    ['block_number', '12x', 'bad_format'],
    ['onchain_timestamp', 'x', 'bad_format'],
    ['onchain_timestamp', -5, 'out_of_range'],
    ['restored', 0, 'wrong_type'],
    ['checked_at', '', 'bad_format'],
    ['contract_address', '0x', 'bad_format'],
    ['user_id', OTHER, 'mismatch'],
  ];
  for (const [column, value, reason] of checkCases) {
    it(`verification_checks.${column} = ${short(value)} is rejected (${reason})`, () => {
      const e = readFails(() =>
        eventFromRows(eventRow, [], [{ ...checkRow, [column]: value }], { userId: USER }),
      );
      expect(e.table).toBe('verification_checks');
      expect(e.reason).toBe(reason);
    });
  }
});
