/**
 * `ProvenanceRepository` over the narrow cloud client (design 4.2, 5.4, R-14.3).
 *
 * Insert-only semantics (design 5.4, "Immutable rows"): inserting an id that exists with equal
 * content returns the stored record; with different content it is an `integrity` error and the
 * stored row is never touched. The repository never sends an update to an event or a check. The one
 * update is the receipt of a pending transaction (`pending` to a terminal value, once).
 *
 * `bigint` columns are requested as text (`block_number:block_number::text`) so that JavaScript
 * never rounds them. UNVERIFIED against a live PostgREST until P16.5/P16.10.
 *
 * `confirmed_at` is not modeled in core and is never written.
 *
 * Event hash (design 4.2, 10.5, R-8.9). The database cannot compute Keccak-256, so this repository
 * does. `appendEvent` recomputes `keccak256(canonical_json)` and refuses (`validation`, field
 * `eventHash`) an event whose hash differs, before any request. Every event that leaves this
 * repository (`getEvent`, `listEvents`, the stored event returned by `appendEvent`) is checked the
 * same way. For `getEvent` and the stored event of `appendEvent` a mismatch is an `integrity` error
 * and the event is never returned. `listEvents` skips an event that does not verify and lists its
 * id in `failed` (`hash_mismatch`, owner decision 16.6). A row the mappers reject is skipped the same
 * way (`invalid_record`, owner decision 16.11); its id is `null` when it is not a UUID.
 *
 * Reads never change a row. The only requests this repository sends to the three provenance tables
 * are inserts, the deletion of an event (with its children by cascade), reads, and the one receipt
 * update of a pending transaction.
 */
import type { AnchorTx, ProvenanceEvent, VerificationCheck } from '../../core/model/types';
import {
  validateAnchorTx,
  validateNewProvenanceEvent,
  validateReceiptUpdate,
  validateVerificationCheck,
} from '../../core/model/validate';
import { deepEqual } from '../../core/model/immutable';
import { eventHashMatches, hashCanonicalJson } from '../../core/events';
import { conflict, err, integrity, notFound, ok, validation, type Result } from '../../core/result';
import type {
  FailedProvenanceRecord,
  ProvenanceList,
  ProvenanceRepository,
} from '../../services/repositories';
import {
  IN_CHUNK,
  chunks,
  codeOf,
  fail,
  fetchAll,
  field,
  isUuid,
  mapped,
  readableId,
  rowsOf,
  send,
  type Ctx,
} from './cloudSupport';
import {
  anchorTxFromRow,
  anchorTxToRows,
  eventFromRows,
  eventToRow,
  receiptUpdateToRow,
  type ReceiptRow,
  verificationFromRow,
  verificationToRow,
} from './mappers';

const TX_COLUMNS =
  'id,event_id,user_id,chain_id,contract_address,submitter_address,tx_hash,submitted_at,receipt,restored,block_number:block_number::text';
const CHECK_COLUMNS =
  'id,event_id,user_id,checked_at,chain_id,contract_address,submitter_address,block_number:block_number::text,result,onchain_timestamp:onchain_timestamp::text,restored';

function emptyList(): ProvenanceList {
  return { events: [], failed: [] };
}

type Child = 'anchor_transactions' | 'verification_checks';

export function createProvenanceRepository(ctx: Ctx): ProvenanceRepository {
  const events = () => ctx.client.from('provenance_events');
  const sub = { userId: ctx.userId };

  /** `keccak256(canonical_json)` must equal `event_hash`; otherwise the event is not returned. */
  function verified(event: ProvenanceEvent): Result<ProvenanceEvent> {
    return eventHashMatches(event, ctx.keccak256)
      ? ok(event)
      : err(integrity('provenance_event', event.id));
  }

  async function eventRow(id: string): Promise<Result<unknown>> {
    const o = await send(ctx, events().select('*').eq('id', id).maybeSingle());
    if (!o.ok) return fail(o);
    return o.data === null || o.data === undefined
      ? err(notFound('provenance_event', id))
      : ok(o.data);
  }

  /** Children of the given events, in their natural order, or of every event when `ids` is null. */
  async function childRows(
    table: Child,
    ids: readonly string[] | null,
  ): Promise<Result<unknown[]>> {
    const columns = table === 'anchor_transactions' ? TX_COLUMNS : CHECK_COLUMNS;
    const orderBy = table === 'anchor_transactions' ? 'submitted_at' : 'checked_at';
    const batches = ids === null ? [null] : chunks(ids, IN_CHUNK);
    const all: unknown[] = [];
    for (const batch of batches) {
      const rows = await fetchAll(ctx, (from, to) => {
        const base = ctx.client.from(table).select(columns);
        return (batch === null ? base : base.in('event_id', batch))
          .order(orderBy)
          .order('id')
          .range(from, to);
      });
      if (!rows.ok) return rows;
      all.push(...rows.value);
    }
    return ok(all);
  }

  /** One entry per event row, in row order: the event, or why the row could not be decoded. */
  function assemble(
    eventRows: readonly unknown[],
    txRows: readonly unknown[],
    checkRows: readonly unknown[],
  ): { id: string | null; event: Result<ProvenanceEvent> }[] {
    // Maps rows to events. A row the mappers reject is reported per row: `getEvent` fails on it,
    // `listEvents` skips and flags it. The hash check is the caller's.
    const group = (rows: readonly unknown[]): Map<string, unknown[]> => {
      const m = new Map<string, unknown[]>();
      for (const r of rows) {
        const k = String(field(r, 'event_id'));
        m.set(k, [...(m.get(k) ?? []), r]);
      }
      return m;
    };
    const txs = group(txRows);
    const checks = group(checkRows);
    return eventRows.map((row) => {
      const id = String(field(row, 'id'));
      return {
        id: readableId(row),
        event: mapped(() => eventFromRows(row, txs.get(id) ?? [], checks.get(id) ?? [], sub), id),
      };
    });
  }

  async function loadEvent(id: string): Promise<Result<ProvenanceEvent>> {
    if (!isUuid(id)) return err(notFound('provenance_event', id));
    const row = await eventRow(id);
    if (!row.ok) return row;
    const txs = await childRows('anchor_transactions', [id]);
    if (!txs.ok) return txs;
    const checks = await childRows('verification_checks', [id]);
    if (!checks.ok) return checks;
    const first = assemble([row.value], txs.value, checks.value)[0];
    if (first === undefined) return err(notFound('provenance_event', id));
    return first.event.ok ? verified(first.event.value) : first.event;
  }

  async function existingTx(id: string): Promise<Result<{ row: unknown; tx: AnchorTx } | null>> {
    const o = await send(
      ctx,
      ctx.client.from('anchor_transactions').select(TX_COLUMNS).eq('id', id).maybeSingle(),
    );
    if (!o.ok) return fail(o);
    if (o.data === null || o.data === undefined) return ok(null);
    const tx = mapped(() => anchorTxFromRow(o.data, sub), id);
    return tx.ok ? ok({ row: o.data, tx: tx.value }) : tx;
  }

  /** pending to terminal, or a no-op when the same terminal value is already stored. */
  async function finishSettle(txId: string, row: ReceiptRow): Promise<Result<AnchorTx>> {
    const o = await send(
      ctx,
      ctx.client
        .from('anchor_transactions')
        .update(row)
        .eq('id', txId)
        .eq('receipt', 'pending')
        .select(TX_COLUMNS),
    );
    if (!o.ok) return fail(o);
    const updated = rowsOf(o.data)[0];
    if (updated !== undefined) return mapped(() => anchorTxFromRow(updated, sub), txId);
    const existing = await existingTx(txId);
    if (!existing.ok) return existing;
    if (existing.value === null) return err(notFound('anchor_transaction', txId));
    const tx = existing.value.tx;
    return tx.receipt === row.receipt && tx.blockNumber === row.block_number
      ? ok(tx)
      : err(conflict('anchor_transaction', 'invalid_transition'));
  }

  return {
    async appendEvent(input) {
      const v = validateNewProvenanceEvent(input);
      if (!v.ok) return v;
      const row = mapped(() => eventToRow(v.value));
      if (!row.ok) return row;
      // The client is the only party that can check the hash, so it does so before storing.
      const computed = hashCanonicalJson(row.value.canonical_json, ctx.keccak256);
      if (!computed.ok || computed.value !== row.value.event_hash) {
        return err(validation([{ field: 'eventHash', issue: 'mismatch' }]));
      }
      const o = await send(ctx, events().insert(row.value).select('*').single());
      if (o.ok) {
        const stored = mapped(() => eventFromRows(o.data, [], [], sub), row.value.id);
        return stored.ok ? verified(stored.value) : stored;
      }
      const code = codeOf(o);
      if (code === '23503') return err(notFound('world', v.value.worldId ?? undefined));
      if (code !== '23505') return fail(o);
      // Duplicate id (same content: return it; different: integrity) or duplicate hash.
      const found = await loadEvent(row.value.id);
      if (!found.ok) {
        return found.error.kind === 'not_found'
          ? err(conflict('provenance_event', 'already_exists'))
          : found;
      }
      const stored = found.value;
      const same =
        stored.type === v.value.type &&
        stored.worldId === v.value.worldId &&
        stored.entityKey === v.value.entityKey &&
        stored.canonicalJson === v.value.canonicalJson &&
        stored.salt === v.value.salt &&
        stored.eventHash === v.value.eventHash;
      return same ? ok(stored) : err(integrity('provenance_event', row.value.id));
    },

    getEvent: loadEvent,

    async listEvents(filter) {
      const worldId = filter?.worldId;
      if (typeof worldId === 'string' && !isUuid(worldId)) return ok(emptyList());
      const rows = await fetchAll(ctx, (from, to) => {
        const base = events().select('*');
        const filtered =
          worldId === undefined
            ? base
            : worldId === null
              ? base.is('world_id', null)
              : base.eq('world_id', worldId);
        return filtered.order('created_at').order('id').range(from, to);
      });
      if (!rows.ok) return rows;
      if (rows.value.length === 0) return ok(emptyList());
      const ids = worldId === undefined ? null : rows.value.map((r) => String(field(r, 'id')));
      const txs = await childRows('anchor_transactions', ids);
      if (!txs.ok) return txs;
      const checks = await childRows('verification_checks', ids);
      if (!checks.ok) return checks;
      const list: ProvenanceEvent[] = [];
      const failed: FailedProvenanceRecord[] = [];
      for (const { id, event } of assemble(rows.value, txs.value, checks.value)) {
        if (!event.ok) failed.push({ id, reason: 'invalid_record' });
        else if (eventHashMatches(event.value, ctx.keccak256)) list.push(event.value);
        else failed.push({ id: event.value.id, reason: 'hash_mismatch' });
      }
      return ok({ events: list, failed });
    },

    async deleteEvent(id) {
      if (!isUuid(id)) return err(notFound('provenance_event', id));
      const o = await send(ctx, events().delete().eq('id', id).select('id'));
      if (!o.ok) return fail(o);
      return rowsOf(o.data).length === 0 ? err(notFound('provenance_event', id)) : ok(undefined);
    },

    async addTransaction(eventId, transaction) {
      const v = validateAnchorTx(transaction);
      if (!v.ok) return v;
      const rows = mapped(() => anchorTxToRows(eventId, v.value));
      if (!rows.ok) return rows;
      const { insert, settle: terminal } = rows.value;
      const o = await send(
        ctx,
        ctx.client.from('anchor_transactions').insert(insert).select(TX_COLUMNS).single(),
      );
      if (o.ok) {
        const stored = mapped(() => anchorTxFromRow(o.data, sub), insert.id);
        if (!stored.ok || !terminal) return stored;
        return finishSettle(insert.id, terminal);
      }
      const code = codeOf(o);
      if (code === '23503') return err(notFound('provenance_event', eventId));
      if (code !== '23505') return fail(o);

      const existing = await existingTx(insert.id);
      if (!existing.ok) return existing;
      if (existing.value === null) return err(conflict('anchor_transaction', 'already_exists'));
      const { row, tx } = existing.value;
      const normalized = normalizeTx(v.value);
      const sameEvent = field(row, 'event_id') === eventId;
      if (sameEvent && deepEqual(tx, normalized)) return ok(tx);
      const resumable =
        sameEvent &&
        tx.receipt === 'pending' &&
        terminal !== undefined &&
        deepEqual(withoutReceipt(tx), withoutReceipt(normalized));
      if (resumable) return finishSettle(insert.id, terminal);
      return err(integrity('anchor_transaction', insert.id));
    },

    async updateTransactionReceipt(transactionId, update) {
      const v = validateReceiptUpdate(update);
      if (!v.ok) return v;
      const row = mapped(() => receiptUpdateToRow(v.value));
      if (!row.ok) return row;
      if (!isUuid(transactionId)) return err(notFound('anchor_transaction', transactionId));
      return finishSettle(transactionId, row.value);
    },

    async addVerification(eventId, check) {
      const v = validateVerificationCheck(check);
      if (!v.ok) return v;
      const row = mapped(() => verificationToRow(eventId, v.value));
      if (!row.ok) return row;
      const o = await send(
        ctx,
        ctx.client.from('verification_checks').insert(row.value).select(CHECK_COLUMNS).single(),
      );
      if (o.ok) return mapped(() => verificationFromRow(o.data, sub), row.value.id);
      const code = codeOf(o);
      if (code === '23503') return err(notFound('provenance_event', eventId));
      if (code !== '23505') return fail(o);
      const existing = await send(
        ctx,
        ctx.client
          .from('verification_checks')
          .select(CHECK_COLUMNS)
          .eq('id', row.value.id)
          .maybeSingle(),
      );
      if (!existing.ok) return fail(existing);
      if (existing.data === null || existing.data === undefined) {
        return err(integrity('verification_check', row.value.id));
      }
      const stored = mapped(() => verificationFromRow(existing.data, sub), row.value.id);
      if (!stored.ok) return stored;
      const wanted: VerificationCheck = { ...v.value, restored: v.value.restored === true };
      const same = field(existing.data, 'event_id') === eventId && deepEqual(stored.value, wanted);
      return same ? ok(stored.value) : err(integrity('verification_check', row.value.id));
    },
  };
}

function withoutReceipt(tx: AnchorTx): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(tx).filter(([k]) => k !== 'receipt' && k !== 'blockNumber'),
  );
}

/** The stored form: `restored` is present only when true. */
function normalizeTx(tx: AnchorTx): AnchorTx {
  const { restored, ...rest } = tx;
  return restored === true ? { ...rest, restored: true } : rest;
}
