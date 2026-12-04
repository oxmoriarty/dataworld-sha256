import { describe, expect, it } from 'vitest';
import { deriveStatus } from '../../../core/events';
import type { AnchorTx, ProvenanceEvent, VerificationCheck } from '../../../core/model/types';
import { RECENT_COUNT, STATUS_ORDER, summarizeProvenance } from './summary';

const tx = (receipt: AnchorTx['receipt'], restored?: boolean): AnchorTx => ({
  id: `t-${receipt}`,
  txHash: `0x${'aa'.repeat(32)}`,
  chainId: 84532,
  contract: `0x${'bb'.repeat(20)}`,
  submitter: `0x${'cc'.repeat(20)}`,
  submittedAt: 100,
  receipt,
  ...(receipt === 'pending' ? {} : { blockNumber: '7' }),
  ...(restored === undefined ? {} : { restored }),
});
const check = (result: VerificationCheck['result'], restored?: boolean): VerificationCheck => ({
  id: `c-${result}`,
  checkedAt: 200,
  chainId: 84532,
  contract: `0x${'bb'.repeat(20)}`,
  submitter: `0x${'cc'.repeat(20)}`,
  blockNumber: '8',
  result,
  ...(restored === undefined ? {} : { restored }),
});
const event = (
  n: number,
  transactions: AnchorTx[] = [],
  verifications: VerificationCheck[] = [],
): ProvenanceEvent => ({
  id: `e${String(n)}`,
  type: 'dataset_snapshot',
  worldId: 'w',
  schemaVersion: 1,
  canonicalJson: '{}',
  salt: `0x${'11'.repeat(32)}`,
  eventHash: `0x${String(n % 10).repeat(64)}`,
  createdAt: 1000 + n,
  transactions,
  verifications,
});

describe('summarizeProvenance', () => {
  it('counts every record exactly once by its derived status', () => {
    const events = [
      event(1),
      event(2, [tx('pending')]),
      event(3, [tx('success')]),
      event(4, [tx('success')], [check('match')]),
      event(5, [tx('reverted')]),
      event(6, [tx('dropped')]),
      event(7, [tx('success')], [check('mismatch')]),
      // A restored match is history, not a verification.
      event(8, [tx('success')], [check('match', true)]),
    ];
    const summary = summarizeProvenance(events);
    expect(summary.total).toBe(events.length);
    expect(summary.byStatus).toEqual({
      local: 1,
      submitted: 1,
      confirmed: 3,
      verified: 1,
      failed: 2,
    });
    expect(STATUS_ORDER.reduce((n, s) => n + summary.byStatus[s], 0)).toBe(events.length);
    // The counts agree with deriveStatus record by record.
    for (const status of STATUS_ORDER) {
      expect(events.filter((e) => deriveStatus(e).status === status)).toHaveLength(
        summary.byStatus[status],
      );
    }
  });

  it('lists the most recent five, newest first', () => {
    const events = Array.from({ length: 8 }, (_, i) => event(i + 1));
    const summary = summarizeProvenance(events);
    expect(summary.recent.map((e) => e.id)).toEqual(['e8', 'e7', 'e6', 'e5', 'e4']);
    expect(summary.recent).toHaveLength(RECENT_COUNT);
  });

  it('is empty for no records', () => {
    expect(summarizeProvenance([])).toEqual({
      total: 0,
      byStatus: { local: 0, submitted: 0, confirmed: 0, verified: 0, failed: 0 },
      recent: [],
    });
  });
});
