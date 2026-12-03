// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiscardDeletedWorld, discardConfirmText } from './SyncStatus';

afterEach(cleanup);

describe('discarding a world deleted in the cloud', () => {
  it('asks first, names what is lost, and discards only after the second click', async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    render(<DiscardDeletedWorld name="Plant A" onDiscard={onDiscard} />);
    await user.click(screen.getByRole('button', { name: 'Discard this world on this device' }));
    expect(onDiscard).not.toHaveBeenCalled();
    const confirm = screen.getByTestId('discard-confirm');
    expect(confirm.textContent).toContain(discardConfirmText('Plant A'));
    expect(confirm.textContent).toContain('every change made on this device that was not sent');
    await user.click(screen.getByRole('button', { name: 'Discard and lose unsent changes' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('keeps the world when the user backs out', async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    render(<DiscardDeletedWorld name="Plant A" onDiscard={onDiscard} />);
    await user.click(screen.getByRole('button', { name: 'Discard this world on this device' }));
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(onDiscard).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Discard this world on this device' })).toBeTruthy();
  });
});
