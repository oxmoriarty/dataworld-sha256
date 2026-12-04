// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { syncActions } from '../../state';
import { viewOperations, SYNC_REASON_TEXT } from '../../state/syncDiagnostics';
import type { OutboxOperation } from '../../services/sync/operations';
import { createSyncedApp } from '../../testing/syncedApp';
import { Header } from './Header';
import {
  clockTime,
  effectiveHold,
  holdSentence,
  nextAttemptOf,
  worldSyncState,
} from './syncDisplay';
import { syncChipText } from './SyncStatus';

afterEach(cleanup);

function op(patch: Partial<OutboxOperation>): OutboxOperation {
  return {
    id: 'id',
    seq: 1,
    userId: 'u',
    worldId: 'w1',
    kind: 'scenario.upsert',
    payload: {},
    state: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    createdAt: 1,
    ...patch,
  };
}

const base = { status: 'idle', pending: 2, attention: 0, lastSyncedAt: 1 } as const;
const AT = Date.UTC(2026, 0, 2, 3, 4, 5);

describe('chip text for a hold', () => {
  it('says the sync is paused and asks to sign in again', () => {
    expect(syncChipText({ ...base, hold: 'auth_required' })).toBe('Sync: paused, sign in again');
    // Nothing else hides it.
    expect(syncChipText({ ...base, attention: 1, hold: 'auth_required' })).toBe(
      'Sync: paused, sign in again',
    );
  });

  it('says the sync is retrying, with the next attempt', () => {
    expect(syncChipText({ ...base, hold: 'retrying', nextAttemptAt: AT })).toBe(
      `Sync: retrying, next attempt at ${clockTime(AT)}`,
    );
    expect(syncChipText({ ...base, hold: 'retrying' })).toBe('Sync: retrying shortly');
    // A problem that needs the user comes before a retry that needs nobody.
    expect(syncChipText({ ...base, attention: 1, hold: 'retrying', nextAttemptAt: AT })).toBe(
      'Sync: needs attention (1)',
    );
  });

  it('keeps syncing, offline and cloud unavailable first, and the old texts without a hold', () => {
    expect(syncChipText({ ...base, status: 'syncing', hold: 'retrying' })).toBe('Sync: syncing');
    expect(syncChipText({ ...base, status: 'offline', hold: 'auth_required' })).toBe(
      'Sync: offline, 2 changes saved on this device',
    );
    expect(syncChipText({ ...base, status: 'cloud_unavailable', hold: 'retrying' })).toBe(
      'Sync: cloud unavailable, 2 changes saved on this device',
    );
    expect(syncChipText({ ...base, hold: null })).toBe('Sync: 2 changes waiting to sync');
  });
});

describe('hold from the queue', () => {
  it('a tab that did not run the sync reads the hold from the queue', () => {
    const paused = viewOperations([op({ lastError: 'auth' })], 0);
    expect(paused[0]?.reason).toBe('sign_in');
    expect(effectiveHold(null, paused)).toBe('auth_required');
    const later = viewOperations(
      [op({ attempts: 1, lastError: 'transient', nextAttemptAt: 9000 })],
      0,
    );
    expect(effectiveHold(null, later)).toBe('retrying');
    expect(nextAttemptOf(later)).toBe(9000);
    expect(effectiveHold(null, viewOperations([op({})], 0))).toBeNull();
    // The controller's own hold wins.
    expect(effectiveHold('retrying', paused)).toBe('retrying');
  });

  it('words each hold, with the time of the next attempt', () => {
    expect(holdSentence('auth_required', null)).toContain('Sign in again');
    expect(holdSentence('retrying', AT)).toContain(clockTime(AT));
    expect(holdSentence('retrying', null)).toContain('shortly');
    expect(holdSentence(null, null)).toBeNull();
  });

  it('shows the hold for a world with waiting changes', () => {
    const operations = viewOperations([op({ lastError: 'auth' })], 0);
    const input = { status: 'idle', operations, worldId: 'w1', location: 'cloud-pending' } as const;
    expect(worldSyncState({ ...input, hold: 'auth_required' })).toMatchObject({
      kind: 'attention',
      text: 'Paused, sign in again, 1 change saved on this device',
    });
    expect(worldSyncState({ ...input, hold: 'retrying' })).toMatchObject({
      kind: 'pending',
      text: '1 change waiting to sync, retrying',
    });
    expect(worldSyncState({ ...input })).toMatchObject({ text: '1 change waiting to sync' });
  });
});

describe('header and details', () => {
  it('shows the sign-in pause in the chip and the details, and clears it', async () => {
    const user = userEvent.setup();
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <Header variant="app" />
      </app.Wrapper>,
    );
    const chip = await screen.findByRole('button', { name: /^Sync: .*Show details$/ });
    act(() => {
      syncActions.setHold(app.stores().sync, 'auth_required');
    });
    expect(screen.getByRole('button', { name: /^Sync: paused, sign in again/ })).toBeTruthy();
    await user.click(chip);
    const panel = screen.getByRole('region', { name: 'Sync details' });
    expect(within(panel).getByText(/Sign in again to continue/)).toBeTruthy();
    act(() => {
      syncActions.setHold(app.stores().sync, null);
    });
    expect(screen.queryByRole('button', { name: /paused, sign in again/ })).toBeNull();
    expect(within(panel).queryByText(/Sign in again to continue/)).toBeNull();
  });

  it('shows the retry time, and lists a held operation under its sign-in reason', async () => {
    const user = userEvent.setup();
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <Header variant="app" />
      </app.Wrapper>,
    );
    const chip = await screen.findByRole('button', { name: /^Sync: .*Show details$/ });
    act(() => {
      syncActions.setSnapshot(app.stores().sync, {
        pendingOperations: 1,
        attentionOperations: 0,
        lastSyncedAt: AT,
        deletedInCloud: [],
        operations: viewOperations(
          [op({ attempts: 1, lastError: 'transient', nextAttemptAt: 9e12 })],
          0,
        ),
      });
      syncActions.setHold(app.stores().sync, 'retrying');
    });
    expect(
      screen.getByRole('button', {
        name: new RegExp(`^Sync: retrying, next attempt at ${clockTime(9e12)}`),
      }),
    ).toBeTruthy();
    await user.click(chip);
    const panel = screen.getByRole('region', { name: 'Sync details' });
    expect(within(panel).getByText(new RegExp(`Next attempt at ${clockTime(9e12)}`))).toBeTruthy();

    act(() => {
      syncActions.setSnapshot(app.stores().sync, {
        pendingOperations: 1,
        attentionOperations: 0,
        lastSyncedAt: AT,
        deletedInCloud: [],
        operations: viewOperations([op({ lastError: 'auth' })], 0),
      });
      // This tab did not run the sync: the queue alone says why it waits.
      syncActions.setHold(app.stores().sync, null);
    });
    expect(screen.getByRole('button', { name: /^Sync: paused, sign in again/ })).toBeTruthy();
    const problems = within(panel).getByRole('list', { name: 'Sync problems' });
    expect(problems.textContent).toContain(SYNC_REASON_TEXT.sign_in);
  });
});
