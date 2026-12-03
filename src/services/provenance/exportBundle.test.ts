import { describe, expect, it } from 'vitest';
import type { AnchorTx, ProvenanceEvent } from '../../core/model/types';
import { parseVerificationBundle } from '../../core/verifier';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../../testing/eventFixtures';
import { exportVerificationBundle, NO_TRANSACTION_REASON } from './exportBundle';

const SUBMITTER = `0x${'ab'.repeat(20)}` as const;
const CONTRACT = `0x${'cd'.repeat(20)}` as const;

const tx = (n: number, over: Partial<AnchorTx> = {}): AnchorTx => ({
  id: `private-tx-id-${String(n)}`,
  txHash: `0x${n.toString(16).padStart(64, '0')}`,
  chainId: 84532,
  contract: CONTRACT,
  submitter: SUBMITTER,
  submittedAt: 1000 + n,
  receipt: 'success',
  blockNumber: String(100 + n),
  ...over,
});

const event = (transactions: readonly AnchorTx[]): ProvenanceEvent => ({
  id: 'private-event-id',
  type: 'entity_state_change',
  worldId: 'a-supabase-world-id',
  entityKey: 'bs-02',
  schemaVersion: 1,
  canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
  salt: FIXTURE_SALT,
  eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  createdAt: 1_700_000_000,
  transactions,
  verifications: [],
});

describe('exportVerificationBundle', () => {
  it('is unavailable, with a reason, for a record that was never submitted', () => {
    const r = exportVerificationBundle(event([]));
    expect(!r.ok && r.error).toEqual({ kind: 'no_transaction', message: NO_TRANSACTION_REASON });
  });

  it('builds a bundle that passes the importer and carries no account or world data', () => {
    const r = exportVerificationBundle(event([tx(1), tx(2, { receipt: 'pending' })]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const parsed = parseVerificationBundle(r.value.text);
    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.value.transactions).toHaveLength(2);
    expect(parsed.ok && parsed.value.salt).toBe(FIXTURE_SALT);
    expect(Object.keys(JSON.parse(r.value.text) as object).sort()).toEqual(
      [
        'canonicalJson',
        'chainId',
        'contract',
        'eventHash',
        'eventType',
        'format',
        'instructions',
        'salt',
        'submitter',
        'transactions',
        'version',
      ].sort(),
    );
    for (const forbidden of [
      'a-supabase-world-id',
      'private-event-id',
      'private-tx-id',
      'worldId',
      'userId',
      'email',
    ]) {
      expect(r.value.text).not.toContain(forbidden);
    }
    expect(r.value.filename).toMatch(/^dataworld-bundle-[0-9a-f]{12}\.json$/);
  });

  it('lists only transactions made with the same contract and submitter as the latest one', () => {
    const other = `0x${'ee'.repeat(20)}` as const;
    const r = exportVerificationBundle(event([tx(1, { submitter: other }), tx(2)]));
    const parsed = r.ok ? parseVerificationBundle(r.value.text) : null;
    expect(parsed?.ok && parsed.value.transactions.map((t) => t.blockNumber)).toEqual(['102']);
  });
});
