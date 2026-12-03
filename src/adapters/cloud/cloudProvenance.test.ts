import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalize } from '../../core/events';
import type { Result } from '../../core/result';
import type { AnchorTx, NewProvenanceEvent, VerificationCheck } from '../../core/model/types';
import { OTHER_USER, TEST_USER, createFakeCloud } from '../../testing/fakeCloud';
import { createFakeSupabase, type FakeSupabase } from '../../testing/fakeSupabase';
import {
  eventHashOf,
  makeEvent,
  makeTransaction,
  makeVerification,
} from '../../testing/repository-contract';
import { W1, bigWorld, error, value } from '../../testing/cloudWorldFixtures';
import { createCloudRepositories } from './cloudRepositories';
import { viemKeccak256 } from '../chain/keccak';

// Provenance repositories against the in-repo fake (P16.10). The fake models RLS, column grants and
// the guard triggers from the migrations; whether the live project does the same is listed in
// docs/pending-live-checks.md.
const E = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function sealed(
  n: number,
  text: string,
  over: Partial<NewProvenanceEvent> = {},
): NewProvenanceEvent {
  const canonicalJson = canonicalize({ n, text });
  return {
    ...makeEvent('1'),
    id: E(n),
    worldId: null,
    canonicalJson,
    eventHash: eventHashOf(canonicalJson),
    ...over,
  };
}
const check = (n: number, over: Partial<VerificationCheck> = {}): VerificationCheck => ({
  ...makeVerification('1'),
  id: E(200 + n),
  ...over,
});
const tx = (n: number, over: Partial<AnchorTx> = {}): AnchorTx => ({
  ...makeTransaction('1'),
  id: E(100 + n),
  txHash: `0x${(1000 + n).toString(16).padStart(64, '0')}`,
  ...over,
});

function twoUsers() {
  const backend = createFakeSupabase({ now: () => Date.UTC(2026, 0, 1) });
  const a = createFakeCloud({ backend, userId: TEST_USER }).repos;
  const b = createFakeCloud({ backend, userId: OTHER_USER }).repos;
  return { backend, a, b };
}

/** Everything stored for provenance, as text. */
function stored(b: FakeSupabase): string {
  return JSON.stringify(
    ['provenance_events', 'anchor_transactions', 'verification_checks'].map((t) => b.rows(t)),
    (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
  );
}

describe('who can see provenance rows', () => {
  async function seeded() {
    const { backend, a, b } = twoUsers();
    value(await a.provenance.appendEvent(sealed(1, 'one')));
    value(await a.provenance.addTransaction(E(1), tx(1)));
    value(await a.provenance.addVerification(E(1), check(1)));
    return { backend, a, b };
  }

  it('shows another user nothing, through the repository and the raw API', async () => {
    const { backend, a, b } = await seeded();
    expect(value(await b.provenance.listEvents()).events).toEqual([]);
    expect(error(await b.provenance.getEvent(E(1))).kind).toBe('not_found');
    expect(value(await a.provenance.listEvents()).events).toHaveLength(1);
    for (const table of ['provenance_events', 'anchor_transactions', 'verification_checks']) {
      const r = await backend.client(OTHER_USER).from(table).select('*');
      expect(r.error).toBeNull();
      expect(r.data).toEqual([]);
    }
  });

  it('shows another user no children and lets them neither extend nor change the event', async () => {
    const { backend, b } = await seeded();
    const before = stored(backend);
    expect(error(await b.provenance.addTransaction(E(1), tx(2))).kind).toBe('not_found');
    expect(error(await b.provenance.addVerification(E(1), check(2))).kind).toBe('not_found');
    expect(error(await b.provenance.deleteEvent(E(1))).kind).toBe('not_found');
    expect(
      error(await b.provenance.updateTransactionReceipt(E(101), { receipt: 'success' })).kind,
    ).toBe('not_found');
    expect(stored(backend)).toBe(before);
  });

  it('shows a request with only the publishable key nothing, and it can write nothing', async () => {
    const { backend } = await seeded();
    const before = stored(backend);
    const anon = createCloudRepositories({
      client: backend.client(null),
      userId: TEST_USER,
      keccak256: viemKeccak256,
    }).provenance;
    const results: Result<unknown>[] = [
      await anon.listEvents(),
      await anon.getEvent(E(1)),
      await anon.appendEvent(sealed(2, 'two')),
      await anon.deleteEvent(E(1)),
      await anon.addTransaction(E(1), tx(2)),
    ];
    for (const result of results) {
      expect(error(result).kind).toBe('permission_denied');
    }
    for (const table of ['provenance_events', 'anchor_transactions', 'verification_checks']) {
      const r = await backend.client(null).from(table).select('*');
      expect(r.data).toBeNull();
      expect(r.status).toBe(401);
      expect(r.error?.code).toBe('42501');
    }
    expect(stored(backend)).toBe(before);
  });

  it('refuses a row written under another user id (forged user_id)', async () => {
    const { backend } = await seeded();
    const forged = await backend
      .client(OTHER_USER)
      .from('provenance_events')
      .insert({
        id: E(9),
        user_id: TEST_USER,
        event_type: 'scenario_report',
        canonical_json: '{}',
        salt: makeEvent('1').salt,
        event_hash: eventHashOf('{}'),
      });
    expect(forged.error?.code).toBe('42501');
  });
});

describe('insert-only provenance rows (R-14.3 AC3, R-8.9 AC3)', () => {
  async function seeded() {
    const { backend, a } = twoUsers();
    value(await a.provenance.appendEvent(sealed(1, 'one')));
    value(await a.provenance.addTransaction(E(1), tx(1)));
    value(await a.provenance.addVerification(E(1), check(1)));
    return { backend, a, db: backend.client(TEST_USER) };
  }

  it('refuses every update of an event, even by its owner, column by column', async () => {
    const { backend, db } = await seeded();
    const before = stored(backend);
    for (const column of [
      'canonical_json',
      'salt',
      'event_hash',
      'event_type',
      'schema_version',
      'created_at',
      'world_id',
      'entity_key',
      'user_id',
    ]) {
      const r = await db
        .from('provenance_events')
        .update({ [column]: null })
        .eq('id', E(1));
      expect(r.error?.code, column).toBe('42501');
    }
    expect(stored(backend)).toBe(before);
  });

  it('refuses every update of a verification check, including restored', async () => {
    const { backend, db } = await seeded();
    const before = stored(backend);
    for (const column of ['result', 'restored', 'checked_at', 'block_number', 'user_id']) {
      const r = await db
        .from('verification_checks')
        .update({ [column]: null })
        .eq('event_id', E(1));
      expect(r.error?.code, column).toBe('42501');
    }
    expect(stored(backend)).toBe(before);
  });

  it('allows only the receipt columns of a transaction to change, and once', async () => {
    const { backend, a, db } = await seeded();
    for (const column of ['tx_hash', 'restored', 'event_id', 'chain_id', 'submitter_address']) {
      const r = await db
        .from('anchor_transactions')
        .update({ [column]: null })
        .eq('id', E(101));
      expect(r.error?.code, column).toBe('42501');
    }
    const settled = value(
      await a.provenance.updateTransactionReceipt(E(101), { receipt: 'success', blockNumber: '7' }),
    );
    expect(settled).toMatchObject({ receipt: 'success', blockNumber: '7' });
    // A finished transaction cannot move again (anchor_tx_guard), by the repository or the raw API.
    expect(
      error(await a.provenance.updateTransactionReceipt(E(101), { receipt: 'reverted' })),
    ).toMatchObject({ kind: 'conflict', reason: 'invalid_transition' });
    const raw = await db
      .from('anchor_transactions')
      .update({ receipt: 'reverted' })
      .eq('id', E(101));
    expect(raw.error?.code).toBe('23514');
    expect(backend.rows('anchor_transactions')[0]).toMatchObject({ receipt: 'success' });
  });

  it('keeps restored rules: restored only with a pending receipt, and immutable afterwards', async () => {
    const { backend, a, db } = await seeded();
    const bad = error(
      await a.provenance.addTransaction(E(1), tx(2, { restored: true, receipt: 'success' })),
    );
    expect(bad.kind).toBe('validation');
    const callsBefore = backend.calls.length;
    expect(backend.rows('anchor_transactions')).toHaveLength(1);
    expect(backend.calls.length).toBe(callsBefore);
    const restored = value(await a.provenance.addTransaction(E(1), tx(3, { restored: true })));
    expect(restored).toMatchObject({ restored: true, receipt: 'pending' });
    // The raw API cannot insert a terminal restored row, nor flip the flag later.
    const direct = await db.from('anchor_transactions').insert({
      id: E(150),
      event_id: E(1),
      contract_address: makeTransaction('1').contract,
      submitter_address: makeTransaction('1').submitter,
      tx_hash: `0x${'5'.repeat(64)}`,
      receipt: 'success',
      restored: true,
    });
    expect(direct.error).not.toBeNull();
    const flip = await db.from('anchor_transactions').update({ restored: false }).eq('id', E(103));
    expect(flip.error?.code).toBe('42501');
    expect(
      value(await a.provenance.updateTransactionReceipt(E(103), { receipt: 'success' })),
    ).toMatchObject({ restored: true });
  });

  it('sends no update to an event or a check, whatever is appended again', async () => {
    const { backend, a } = await seeded();
    backend.clearCalls();
    value(await a.provenance.appendEvent(sealed(1, 'one')));
    value(await a.provenance.addVerification(E(1), check(1)));
    value(await a.provenance.addTransaction(E(1), tx(1)));
    error(await a.provenance.appendEvent(sealed(1, 'changed')));
    expect(
      backend.calls.filter(
        (c) =>
          c.operation === 'update' &&
          (c.table === 'provenance_events' || c.table === 'verification_checks'),
      ),
    ).toEqual([]);
  });

  it('keeps the event after its world is deleted, with worldId null (R-8.9 AC6)', async () => {
    const { a } = twoUsers();
    value(await a.worlds.createWorld(bigWorld(3, 0, W1)));
    value(await a.provenance.appendEvent(sealed(7, 'w', { worldId: W1 })));
    expect(value(await a.provenance.getEvent(E(7))).worldId).toBe(W1);
    value(await a.worlds.deleteWorld(W1));
    expect(value(await a.provenance.getEvent(E(7))).worldId).toBeNull();
  });
});

describe('canonical JSON is stored and returned byte for byte', () => {
  const bytesOf = (s: string): string => Buffer.from(s, 'utf8').toString('hex');

  it('round-trips awkward texts exactly, and the hash still verifies', async () => {
    const texts = [
      '',
      'plain',
      ' leading and trailing ',
      'quote " backslash \\ slash /',
      'tab\t newline\n return\r',
      'control \u0001\u001f del \u007f',
      'line sep \u2028 para sep \u2029 nbsp \u00a0 bom \ufeff',
      'é (NFC) and ü',
      'emoji 😀 and astral 𝒳',
      '{"nested":"json text"}',
      'a'.repeat(5000),
    ];
    const { a } = twoUsers();
    for (const [i, text] of texts.entries()) {
      const input = sealed(i + 1, text);
      const first = value(await a.provenance.appendEvent(input));
      const got = value(await a.provenance.getEvent(input.id));
      const listed = value(await a.provenance.listEvents()).events.find((e) => e.id === input.id);
      for (const e of [first, got, listed]) {
        expect(e?.canonicalJson).toBe(input.canonicalJson);
        expect(bytesOf(e?.canonicalJson ?? '')).toBe(bytesOf(input.canonicalJson));
        expect(e?.eventHash).toBe(input.eventHash);
        expect(e?.salt).toBe(input.salt);
      }
    }
  });

  it('round-trips arbitrary text exactly (property)', async () => {
    const { backend, a } = twoUsers();
    let n = 0;
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: 'grapheme', maxLength: 200 }), async (text) => {
        n += 1;
        const input = sealed(n, text);
        value(await a.provenance.appendEvent(input));
        const got = value(await a.provenance.getEvent(input.id));
        expect(
          Buffer.from(got.canonicalJson, 'utf8').equals(Buffer.from(input.canonicalJson, 'utf8')),
        ).toBe(true);
        const row = backend.rows('provenance_events').find((r) => r.id === input.id);
        expect(row?.canonical_json).toBe(input.canonicalJson);
      }),
      { numRuns: 100 },
    );
  });
});

describe('the event hash is checked on write and on every load (design 4.2)', () => {
  it('refuses to store an event whose hash is not keccak256 of its canonical JSON', async () => {
    const { backend, a } = twoUsers();
    const bad = sealed(1, 'x', { eventHash: eventHashOf('something else') });
    expect(error(await a.provenance.appendEvent(bad))).toMatchObject({
      kind: 'validation',
      issues: [{ field: 'eventHash', issue: 'mismatch' }],
    });
    expect(backend.calls).toHaveLength(0);
    expect(backend.rows('provenance_events')).toHaveLength(0);
  });

  it('refuses to store when the injected keccak misbehaves', async () => {
    const backend = createFakeSupabase();
    const repos = createCloudRepositories({
      client: backend.client(TEST_USER),
      userId: TEST_USER,
      keccak256: () => 'nonsense',
    });
    expect(error(await repos.provenance.appendEvent(sealed(1, 'x'))).kind).toBe('validation');
    expect(backend.rows('provenance_events')).toHaveLength(0);
  });

  it('returns an integrity error, never the event, when stored text or hash was doctored', async () => {
    for (const doctor of [
      () => ({ canonical_json: canonicalize({ n: 1, text: 'doctored' }) }),
      () => ({ event_hash: `0x${'cd'.repeat(32)}` }),
    ]) {
      const { backend, a } = twoUsers();
      value(await a.provenance.appendEvent(sealed(1, 'one')));
      value(await a.provenance.appendEvent(sealed(2, 'two')));
      backend.tamper('provenance_events', (r) => r.id === E(1), doctor);
      expect(error(await a.provenance.getEvent(E(1)))).toMatchObject({
        kind: 'integrity',
        resource: 'provenance_event',
        id: E(1),
      });
      // The undamaged event still loads. A list skips the damaged event and flags its id.
      expect(value(await a.provenance.getEvent(E(2))).id).toBe(E(2));
      const listed = value(await a.provenance.listEvents());
      expect(listed.events.map((e) => e.id)).toEqual([E(2)]);
      expect(listed.failed).toEqual([{ id: E(1), reason: 'hash_mismatch' }]);
      // Appending the same id again must not hand the damaged event back as "stored".
      expect(error(await a.provenance.appendEvent(sealed(1, 'one'))).kind).toBe('integrity');
    }
  });

  it('loads an event together with its transactions and checks once it verifies', async () => {
    const { a } = twoUsers();
    value(await a.provenance.appendEvent(sealed(1, 'one')));
    value(await a.provenance.addTransaction(E(1), tx(1)));
    value(await a.provenance.addVerification(E(1), check(1)));
    const got = value(await a.provenance.getEvent(E(1)));
    expect([got.transactions.length, got.verifications.length]).toEqual([1, 1]);
  });
});
