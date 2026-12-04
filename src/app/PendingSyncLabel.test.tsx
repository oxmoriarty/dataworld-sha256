// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { syncActions } from '../state';
import { targetIdOf, viewOperations } from '../state/syncDiagnostics';
import type { OutboxOperation } from '../services/sync/operations';
import { createSyncedApp } from '../testing/syncedApp';
import { NOT_SYNCED_TEXT, PENDING_SYNC_TEXT, PendingSyncLabel } from './PendingSyncLabel';

afterEach(cleanup);

const op = (patch: Partial<OutboxOperation>): OutboxOperation => ({
  id: 'i',
  seq: 1,
  userId: 'u',
  worldId: 'w',
  kind: 'scenario.upsert',
  payload: { mode: 'create', scenario: { id: 'S1', name: 'secret name' } },
  state: 'queued',
  attempts: 0,
  nextAttemptAt: 0,
  lastError: null,
  createdAt: 1,
  ...patch,
});

describe('target ids', () => {
  it('reads only the id of the item an operation is about', () => {
    expect(targetIdOf(op({}))).toBe('S1');
    expect(targetIdOf(op({ payload: { mode: 'update', id: 'S2', patch: { name: 'x' } } }))).toBe(
      'S2',
    );
    expect(
      targetIdOf(op({ kind: 'event.insert', payload: { event: { id: 'E1', salt: 's' } } })),
    ).toBe('E1');
    expect(targetIdOf(op({ kind: 'report.insert', payload: { record: { id: 'R1' } } }))).toBe('R1');
    expect(targetIdOf(op({ kind: 'layout.apply', payload: { worldId: 'w' } }))).toBeNull();
    expect(targetIdOf(op({ payload: 'damaged' }))).toBeNull();
  });
});

describe('pending sync label', () => {
  it('shows for an item with a queued operation and disappears once it is sent', () => {
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <PendingSyncLabel id="S1" />
        <PendingSyncLabel id="S2" />
      </app.Wrapper>,
    );
    expect(screen.queryByText(PENDING_SYNC_TEXT)).toBeNull();
    const snapshot = (ops: OutboxOperation[]) => {
      act(() => {
        syncActions.setSnapshot(app.stores().sync, {
          pendingOperations: ops.length,
          attentionOperations: 0,
          lastSyncedAt: null,
          deletedInCloud: [],
          operations: viewOperations(ops, 0),
        });
      });
    };
    snapshot([op({})]);
    expect(screen.getAllByText(PENDING_SYNC_TEXT)).toHaveLength(1);
    snapshot([]);
    expect(screen.queryByText(PENDING_SYNC_TEXT)).toBeNull();
  });

  it('says a quarantined operation needs attention, and that wins over a queued one', () => {
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <PendingSyncLabel id="S1" />
      </app.Wrapper>,
    );
    const snapshot = (ops: OutboxOperation[]) => {
      act(() => {
        syncActions.setSnapshot(app.stores().sync, {
          pendingOperations: 0,
          attentionOperations: ops.length,
          lastSyncedAt: null,
          deletedInCloud: [],
          operations: viewOperations(ops, 0),
        });
      });
    };
    snapshot([op({ state: 'quarantined' })]);
    expect(screen.getByText(NOT_SYNCED_TEXT)).toBeTruthy();
    expect(screen.queryByText(PENDING_SYNC_TEXT)).toBeNull();
    snapshot([op({ seq: 1 }), op({ seq: 2, state: 'quarantined' })]);
    expect(screen.getByText(NOT_SYNCED_TEXT)).toBeTruthy();
    expect(screen.queryByText(PENDING_SYNC_TEXT)).toBeNull();
    snapshot([]);
    expect(screen.queryByText(NOT_SYNCED_TEXT)).toBeNull();
  });
});
