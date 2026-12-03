// @vitest-environment jsdom
import { cleanup, render as rtlRender, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProvenanceEvent } from '../../../core/model/types';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
} from '../../../state';
import { EventCard } from './EventCard';

/** The card's delete control reads the signed-in stores, so every card renders inside them. */
function render(ui: ReactNode) {
  return rtlRender(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>{ui}</ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

afterEach(cleanup);

const CONTRACT = `0x${'b'.repeat(40)}` as const;
const SUBMITTER = `0x${'c'.repeat(40)}` as const;

function event(over: Partial<ProvenanceEvent> = {}): ProvenanceEvent {
  return {
    id: 'e1',
    type: 'dataset_snapshot',
    worldId: 'w1',
    schemaVersion: 1,
    canonicalJson: '{"n":"1"}',
    salt: `0x${'11'.repeat(32)}`,
    eventHash: `0x${'22'.repeat(32)}`,
    createdAt: 1_700_000_000,
    transactions: [],
    verifications: [],
    ...over,
  };
}

const restoredTx = (receipt: 'pending' | 'success' = 'pending') => ({
  id: 't1',
  txHash: `0x${'3'.repeat(64)}` as const,
  chainId: 84532 as const,
  contract: CONTRACT,
  submitter: SUBMITTER,
  submittedAt: 1_700_000_100,
  receipt,
  restored: true,
});
const restoredCheck = {
  id: 'c1',
  checkedAt: 1_700_000_300,
  chainId: 84532 as const,
  contract: CONTRACT,
  submitter: SUBMITTER,
  blockNumber: '124',
  result: 'match' as const,
  restored: true,
};

describe('a restored record', () => {
  it('is shown as submitted with its transaction marked restored and not yet checked', () => {
    render(
      <ul>
        <EventCard
          event={event({ transactions: [restoredTx()], verifications: [restoredCheck] })}
        />
      </ul>,
    );
    const chip = screen.getByTestId('status-chip');
    expect(chip.textContent).toBe('Submitted');
    expect(chip.getAttribute('data-status')).toBe('submitted');
    const list = screen.getByTestId('restored-transactions');
    expect(list.textContent).toContain('Restored from a backup, not yet checked');
    expect(list.textContent).toContain(`0x${'3'.repeat(64)}`);
  });

  it('shows an earlier match as history from the backup, never as Verified', () => {
    render(
      <ul>
        <EventCard
          event={event({ transactions: [restoredTx()], verifications: [restoredCheck] })}
        />
      </ul>,
    );
    const history = screen.getByTestId('check-history');
    expect(within(history).getByTestId('previous-check').textContent).toBe(
      'Previously verified on 2023-11-14 22:18:20 UTC (from backup)',
    );
    expect(document.body.textContent).not.toMatch(/\bVerified\b/);
    expect(screen.queryByText(/Last check/)).toBeNull();
  });

  it('shows a settled restored transaction as read here', () => {
    render(
      <ul>
        <EventCard event={event({ transactions: [restoredTx('success')] })} />
      </ul>,
    );
    expect(screen.getByTestId('restored-transactions').textContent).toContain(
      'Restored from a backup, receipt read here',
    );
    expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
  });

  it('shows nothing extra for a record that was not restored', () => {
    render(
      <ul>
        <EventCard event={event({ transactions: [{ ...restoredTx(), restored: false }] })} />
      </ul>,
    );
    expect(screen.queryByTestId('restored-transactions')).toBeNull();
    expect(screen.queryByTestId('check-history')).toBeNull();
  });
});
