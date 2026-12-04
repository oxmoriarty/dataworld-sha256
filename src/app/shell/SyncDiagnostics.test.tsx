// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncActions } from '../../state';
import { SYNC_REASON_TEXT, viewOperations } from '../../state/syncDiagnostics';
import type { OutboxOperation } from '../../services/sync/operations';
import { createSyncedApp } from '../../testing/syncedApp';
import { Header } from './Header';
import { worldSyncState } from './syncDisplay';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SECRET = 'salt-0123456789abcdef token=eyJhbGciOi raw database error: relation';

function op(patch: Partial<OutboxOperation>): OutboxOperation {
  return {
    id: 'id',
    seq: 1,
    userId: 'u',
    worldId: 'w1',
    kind: 'scenario.upsert',
    payload: { salt: SECRET },
    state: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    createdAt: 1,
    ...patch,
  };
}

describe('operation view', () => {
  it('keeps the kind, world, state, attempts, a fixed reason and the next attempt, and nothing else', () => {
    const views = viewOperations(
      [
        op({ seq: 1 }),
        op({ seq: 2, state: 'in_progress' }),
        op({ seq: 3, attempts: 2, lastError: SECRET, nextAttemptAt: 5000 }),
        op({ seq: 4, state: 'blocked', blockReason: 'capacity', lastError: SECRET }),
        op({ seq: 5, state: 'blocked', blockReason: 'deleted_in_cloud' }),
        op({ seq: 6, state: 'failed', lastError: SECRET }),
        op({ seq: 7, state: 'quarantined', kind: 'nonsense' as never }),
      ],
      1000,
    );
    expect(views.map((v) => v.reason)).toEqual([
      'waiting',
      'sending',
      'retrying',
      'capacity',
      'deleted_in_cloud',
      'rejected',
      'damaged',
    ]);
    expect(views[2]).toMatchObject({ attempts: 2, nextAttemptAt: 5000 });
    expect(views[0]?.nextAttemptAt).toBeNull();
    expect(views[6]?.kind).toBe('unknown');
    const text = JSON.stringify(views);
    expect(text).not.toContain('salt');
    expect(text).not.toContain('token');
    expect(text).not.toContain('database error');
    expect(Object.keys(views[0] ?? {}).sort()).toEqual([
      'attempts',
      'kind',
      'nextAttemptAt',
      'reason',
      'seq',
      'state',
      'targetId',
      'worldId',
    ]);
  });
});

describe('per-world sync state', () => {
  const base = { status: 'idle', operations: [], worldId: 'w1' } as const;
  it('shows every state with text, and nothing for a session-only world', () => {
    expect(worldSyncState({ ...base, location: 'cloud-synced' })).toMatchObject({
      kind: 'synced',
    });
    expect(worldSyncState({ ...base, location: 'device-queued' })).toMatchObject({
      kind: 'pending',
    });
    expect(worldSyncState({ ...base, location: 'device-queued', status: 'syncing' })).toMatchObject(
      { kind: 'syncing' },
    );
    expect(worldSyncState({ ...base, location: 'cloud-synced', status: 'offline' })).toMatchObject({
      kind: 'offline',
    });
    expect(worldSyncState({ ...base, location: 'local-draft' })).toMatchObject({
      kind: 'local_draft',
    });
    expect(worldSyncState({ ...base, location: 'sample' })).toBeNull();
    const attention = worldSyncState({
      ...base,
      location: 'cloud-pending',
      operations: viewOperations([op({ state: 'blocked', blockReason: 'capacity' })], 0),
    });
    expect(attention?.text).toBe('Needs attention: cloud storage full (1)');
    // Another world's problems do not show on this world.
    expect(
      worldSyncState({
        ...base,
        location: 'cloud-synced',
        operations: viewOperations([op({ worldId: 'w2', state: 'failed' })], 0),
      }),
    ).toMatchObject({ kind: 'synced' });
  });
});

describe('sync details in the header', () => {
  it('opens from the indicator, lists the queue with fixed reasons only, and is axe clean', async () => {
    const user = userEvent.setup();
    const app = createSyncedApp();
    render(
      <app.Wrapper>
        <Header variant="app" />
      </app.Wrapper>,
    );
    const chip = await screen.findByRole('button', { name: /^Sync: .*Show details$/ });
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Sync details' })).toBeNull();
    await user.click(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    const panel = screen.getByRole('region', { name: 'Sync details' });
    expect(within(panel).getByText('No changes are waiting.')).toBeTruthy();
    expect(within(panel).getByText('No problems.')).toBeTruthy();

    act(() => {
      syncActions.setSnapshot(app.stores().sync, {
        pendingOperations: 1,
        attentionOperations: 2,
        lastSyncedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
        deletedInCloud: [],
        operations: viewOperations(
          [
            op({ seq: 1, state: 'queued', attempts: 3, lastError: SECRET, nextAttemptAt: 9e12 }),
            op({ seq: 2, state: 'blocked', blockReason: 'capacity', lastError: SECRET }),
            op({ seq: 3, state: 'failed', lastError: SECRET }),
          ],
          0,
        ),
      });
    });
    expect(within(panel).getByText(/Last successful sync:/)).toBeTruthy();
    const rows = within(within(panel).getByRole('table')).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(rows[1]?.textContent).toContain('Save scenario');
    expect(rows[1]?.textContent).toContain('3');
    expect(rows[1]?.textContent).toContain(SYNC_REASON_TEXT.retrying);
    expect(rows[2]?.textContent).toContain('On hold');
    expect(rows[2]?.textContent).toContain(SYNC_REASON_TEXT.capacity);
    expect(rows[3]?.textContent).toContain(SYNC_REASON_TEXT.rejected);
    expect(screen.getByRole('button', { name: /needs attention: cloud storage full \(2\)/i }));
    const shown = document.body.textContent;
    expect(shown).not.toContain('salt-');
    expect(shown).not.toContain('token=');
    expect(shown).not.toContain('database error');

    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await user.click(chip);
    expect(screen.queryByRole('region', { name: 'Sync details' })).toBeNull();
  });

  it('disables "Sync now" with a reason as soon as the browser reports offline', async () => {
    const app = createSyncedApp();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(
      <app.Wrapper>
        <Header variant="app" />
      </app.Wrapper>,
    );
    const button = await screen.findByRole('button', { name: 'Sync now' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute('aria-describedby')).toBe('sync-now-reason');
    expect(screen.getByText('You are offline. Syncing needs a connection.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Sync: offline/ })).toBeTruthy();
    act(() => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sync now' }).disabled).toBe(
        false,
      );
    });
  });
});
