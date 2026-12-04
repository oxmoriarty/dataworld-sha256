// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok } from '../../core/result';
import type { AuthResult, LogoutScope } from '../../services/auth';
import { ADMIN_CONTACT } from '../../services/support/adminContact';
import { FakeAuthService } from '../../testing/auth';
import { AuthServiceProvider } from '../auth/AuthServiceContext';
import { LogoutProvider } from '../auth/SessionActionsContext';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
} from '../../state';
import AccountView from './Account';

const NEW_PASSWORD = ['new', 'pass', 'word', '9'].join('-');

let auth: FakeAuthService;
let logout: ReturnType<typeof vi.fn<(scope: LogoutScope) => Promise<AuthResult<void>>>>;
beforeEach(() => {
  auth = new FakeAuthService();
  auth.setStoredSession('user-1');
  logout = vi.fn(() => Promise.resolve(ok(undefined)));
  window.history.replaceState(null, '', '/app/account');
});
afterEach(cleanup);

async function setup() {
  const view = render(
    <AuthServiceProvider auth={auth}>
      <LogoutProvider logout={logout}>
        <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('user-1'))}>
          <ProtectedStoresProvider>
            <ProtectedStoresGate>
              <AccountView />
            </ProtectedStoresGate>
          </ProtectedStoresProvider>
        </SessionStoreProvider>
      </LogoutProvider>
    </AuthServiceProvider>,
  );
  await screen.findByLabelText('Full name');
  return { user: userEvent.setup(), ...view };
}

describe('Account', () => {
  it('shows the full name and email', async () => {
    await setup();
    expect(screen.getByLabelText<HTMLInputElement>('Full name').value).toBe('Ada Lovelace');
    expect(screen.getByTestId('account-email').textContent).toBe('ada@example.test');
  });

  it('shows a fixed message when the profile cannot be read', async () => {
    auth.failNext('currentProfile', 'network');
    render(
      <AuthServiceProvider auth={auth}>
        <AccountView />
      </AuthServiceProvider>,
    );
    expect(
      await screen.findByText('No connection. Check your network and try again.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Full name')).toBeNull();
  });

  it('saves a trimmed name and confirms', async () => {
    const { user } = await setup();
    const update = vi.spyOn(auth, 'updateProfile');
    const field = screen.getByLabelText('Full name');
    await user.clear(field);
    await user.type(field, '  Grace Hopper ');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Name saved.')).toBeTruthy();
    expect(update).toHaveBeenCalledExactlyOnceWith({ fullName: 'Grace Hopper' });
    expect(auth.profile.fullName).toBe('Grace Hopper');
  });

  it('validates the name and does not call the service', async () => {
    const { user } = await setup();
    const update = vi.spyOn(auth, 'updateProfile');
    await user.clear(screen.getByLabelText('Full name'));
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByText(/Enter your full name/)).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it('shows a fixed message when the name update fails', async () => {
    const { user } = await setup();
    auth.failNext('updateProfile', 'rate_limited');
    await user.type(screen.getByLabelText('Full name'), 'x');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Too many attempts. Wait a moment and try again.')).toBeTruthy();
    expect(screen.queryByText('Name saved.')).toBeNull();
  });

  it('changes the password, never prefilled, and clears the fields', async () => {
    const { user } = await setup();
    const change = vi.spyOn(auth, 'changePassword');
    const first = screen.getByLabelText<HTMLInputElement>('New password');
    const second = screen.getByLabelText<HTMLInputElement>('Repeat the new password');
    expect(first.value).toBe('');
    await user.type(first, NEW_PASSWORD);
    await user.type(second, NEW_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Password changed.')).toBeTruthy();
    expect(change).toHaveBeenCalledExactlyOnceWith(NEW_PASSWORD);
    expect(first.value).toBe('');
    expect(second.value).toBe('');
    expect(document.body.innerHTML).not.toContain(NEW_PASSWORD);
  });

  it('validates the new password and the confirmation', async () => {
    const { user } = await setup();
    const change = vi.spyOn(auth, 'changePassword');
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByText(/Use at least 8 characters/)).toBeTruthy();
    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await user.type(screen.getByLabelText('Repeat the new password'), 'different-pass');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByText(/passwords do not match/)).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
  });

  it('shows a fixed message and clears the fields when the change fails', async () => {
    const { user } = await setup();
    auth.failNext('changePassword', 'same_password');
    await user.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await user.type(screen.getByLabelText('Repeat the new password'), NEW_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Choose a password you have not used before.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('New password').value).toBe('');
    expect(document.body.innerHTML).not.toContain(NEW_PASSWORD);
  });

  it('signs out locally and, after confirmation, globally', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenLastCalledWith('local');
    await user.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    expect(logout).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Confirm sign out of all devices' }));
    await waitFor(() => {
      expect(logout).toHaveBeenLastCalledWith('global');
    });
  });

  it('has a wallet panel that is separate from the account, local-only storage actions, an account removal notice and a privacy link', async () => {
    await setup();
    const wallet = screen.getByRole('heading', { name: 'Wallet' }).closest('section');
    if (!wallet) throw new Error('no wallet panel');
    expect(wallet.textContent).toMatch(/separate from your account/);
    expect(wallet.textContent).toMatch(/Not connected/);
    expect(within(wallet).getByRole('button', { name: 'Connect wallet' })).toBeTruthy();
    // No field accepts a key or a phrase.
    expect(wallet.querySelectorAll('input, textarea')).toHaveLength(0);
    const storage = screen.getByRole('heading', { name: 'Data and Storage' }).closest('section');
    expect(storage?.textContent).toMatch(/unencrypted browser storage/);
    // Only local actions here. Cloud deletion arrives with P16.14 and is never claimed.
    expect(storage?.textContent).not.toMatch(/cloud (data )?(is|was|has been) deleted/i);
    expect(screen.getByRole('heading', { name: 'Account removal' })).toBeTruthy();
    expect(screen.getByText(/handled by the administrator/)).toBeTruthy();
    // The contact is a marked placeholder until the owner supplies it (OT-5).
    expect(screen.getByTestId('account-removal-how-to').textContent).toContain(ADMIN_CONTACT);
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'Privacy notice' }).getAttribute('href')).toBe(
      '/privacy',
    );
    expect(logout).not.toHaveBeenCalled();
  });

  it('never renders a password or token', async () => {
    await setup();
    const html = document.body.innerHTML;
    expect(html).not.toMatch(/token/i);
    expect(
      Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]')).every(
        (input) => input.value === '',
      ),
    ).toBe(true);
  });

  it('has no axe violations', async () => {
    const { container } = await setup();
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
