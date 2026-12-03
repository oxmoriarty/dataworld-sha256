// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bigWorld, W1, value } from '../../testing/cloudWorldFixtures';
import { TEST_USER, createFakeCloudWithFiles } from '../../testing/fakeCloud';
import type { StoredFilesChecker } from '../../services/storage/reconciliation';
import { StoredFilesCheck } from './StoredFilesCheck';

afterEach(cleanup);

const T0 = Date.UTC(2026, 0, 1);
const HOUR = 3_600_000;
const id = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

async function dirty() {
  const t = createFakeCloudWithFiles({ now: () => T0 });
  value(await t.repos.worlds.createWorld(bigWorld(2, 0, W1)));
  await t.backend
    .client(TEST_USER)
    .from('source_files')
    .insert({
      id: id(1),
      world_id: W1,
      role: 'entities',
      original_name: 'e.csv',
      size_bytes: 3,
      sha256: 'a'.repeat(64),
      storage_path: `${TEST_USER}/${W1}/${id(1)}.csv`,
    });
  t.storage.put('source-csv', `${TEST_USER}/${W1}/${id(2)}.csv`, 'x', T0);
  return t;
}

function show(checker: StoredFilesChecker) {
  render(<StoredFilesCheck checker={checker} now={() => T0 + 2 * HOUR} />);
  return userEvent.setup();
}

describe('Check stored files', () => {
  it('does nothing until started, lists the findings, and changes nothing until confirmed', async () => {
    const t = await dirty();
    const check = vi.spyOn(t.files.storedFiles, 'check');
    const clean = vi.spyOn(t.files.storedFiles, 'cleanUp');
    const user = show(t.files.storedFiles);
    expect(check).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Check stored files' }));
    await screen.findByText(/Checked 1 records and 1 files\. 2 to review\./);
    expect(screen.getByText(/never finished/)).toBeTruthy();
    expect(screen.getByText(/has no record in your account/)).toBeTruthy();
    expect(clean).not.toHaveBeenCalled();
    expect(t.backend.rows('source_files')).toHaveLength(1);
    expect(t.storage.objects()).toHaveLength(1);

    // nothing selected: cleaning up is not available
    const go = screen.getByRole<HTMLButtonElement>('button', { name: 'Clean up selected' });
    expect(go.disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(go);
    // the confirmation step: cancel leaves everything alone
    expect(screen.getByRole('group', { name: 'Confirm clean up' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(clean).not.toHaveBeenCalled();

    await user.click(go);
    await user.click(screen.getByRole('button', { name: 'Confirm clean up' }));
    await screen.findByText(
      'Cleaned up 2, skipped 0 (changed since the check, or too recent), failed 0.',
    );
    expect(clean).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ confirmed: true }),
    );
    expect(t.backend.rows('source_files')).toHaveLength(0);
    expect(t.storage.objects()).toHaveLength(0);
  });

  it('cleans up only the findings that were selected', async () => {
    const t = await dirty();
    const user = show(t.files.storedFiles);
    await user.click(screen.getByRole('button', { name: 'Check stored files' }));
    await screen.findByText(/2 to review/);
    await user.click(screen.getByRole('checkbox', { name: /has no record in your account/ }));
    await user.click(screen.getByRole('button', { name: 'Clean up selected' }));
    await user.click(screen.getByRole('button', { name: 'Confirm clean up' }));
    await screen.findByText(/Cleaned up 1,/);
    expect(t.storage.objects()).toHaveLength(0);
    expect(t.backend.rows('source_files')).toHaveLength(1);
  });

  it('says so when nothing is wrong, and when the check itself fails', async () => {
    const t = createFakeCloudWithFiles({ now: () => T0 });
    const user = show(t.files.storedFiles);
    await user.click(screen.getByRole('button', { name: 'Check stored files' }));
    await screen.findByText(/No problems found\./);

    t.storage.failNext({
      operation: 'list',
      error: { name: 'StorageApiError', message: 'x', status: 503, statusCode: '503' },
    });
    await user.click(screen.getByRole('button', { name: 'Check stored files' }));
    await screen.findByText(/could not be checked\. Nothing was changed/);
  });

  it('never claims cleanup is automatic, and uses no quota wording', async () => {
    const t = await dirty();
    show(t.files.storedFiles);
    const text = document.body.textContent;
    expect(text).toMatch(/not automatic/);
    expect(text).not.toMatch(/quota|allowance/i);
  });

  it('has no axe violations with findings showing', async () => {
    const t = await dirty();
    const user = show(t.files.storedFiles);
    await user.click(screen.getByRole('button', { name: 'Check stored files' }));
    await waitFor(() => {
      expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    });
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
