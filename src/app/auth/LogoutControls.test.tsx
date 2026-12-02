// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '../../core/result';
import { authFailure, type AuthResult, type LogoutScope } from '../../services/auth';
import { LogoutControls } from './LogoutControls';
import { LogoutProvider } from './SessionActionsContext';

afterEach(cleanup);

type Action = (scope: LogoutScope) => Promise<AuthResult<void>>;

function setup(logout: Action) {
  render(
    <LogoutProvider logout={logout}>
      <LogoutControls />
    </LogoutProvider>,
  );
  return userEvent.setup();
}

describe('LogoutControls', () => {
  it("'Sign out' logs out with the explicit local scope", async () => {
    const logout = vi.fn<Action>(() => Promise.resolve(ok(undefined)));
    const user = setup(logout);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalledExactlyOnceWith('local');
  });

  it('signing out of all devices asks first, then uses the explicit global scope', async () => {
    const logout = vi.fn<Action>(() => Promise.resolve(ok(undefined)));
    const user = setup(logout);
    await user.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    expect(logout).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(logout).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    await user.click(screen.getByRole('button', { name: 'Confirm sign out of all devices' }));
    expect(logout).toHaveBeenCalledExactlyOnceWith('global');
  });

  it('never calls logout without a scope', async () => {
    const logout = vi.fn<Action>(() => Promise.resolve(ok(undefined)));
    const user = setup(logout);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await user.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    await user.click(screen.getByRole('button', { name: 'Confirm sign out of all devices' }));
    for (const call of logout.mock.calls) expect(['local', 'global']).toContain(call[0]);
    expect(logout).toHaveBeenCalledTimes(2);
  });

  it('shows a pending state, disables the buttons and ignores a second click', async () => {
    let finish: () => void = () => undefined;
    const logout = vi.fn<Action>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve(ok(undefined));
          };
        }),
    );
    const user = setup(logout);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    const pending = screen.getByRole<HTMLButtonElement>('button', { name: 'Signing out' });
    expect(pending.disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out of all devices' }).disabled,
    ).toBe(true);
    await user.click(pending);
    expect(logout).toHaveBeenCalledTimes(1);
    act(() => {
      finish();
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    });
  });

  it('shows the failure and stays usable', async () => {
    const logout = vi.fn<Action>(() => Promise.resolve(err(authFailure('network'))));
    const user = setup(logout);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alert')).textContent).toContain('No connection');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out' }).disabled).toBe(
      false,
    );
  });

  it('has no axe violations, also while confirming', async () => {
    const user = setup(() => Promise.resolve(ok(undefined)));
    await user.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
