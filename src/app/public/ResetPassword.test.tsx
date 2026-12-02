// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeAuthService } from '../../testing/auth';
import {
  createSessionController,
  createSessionStore,
  sessionActions,
  SessionStoreProvider,
  type SessionController,
} from '../../state';
import { AuthServiceProvider } from '../auth/AuthServiceContext';
import { CompleteResetProvider } from '../auth/SessionActionsContext';
import ResetPasswordView from './ResetPassword';

const NEW_PASSWORD = ['new', 'pass', 'word', '9'].join('-');
const online = { isOnline: () => true, subscribe: () => () => undefined };

let auth: FakeAuthService;
let controller: SessionController;
beforeEach(() => {
  auth = new FakeAuthService();
  window.history.replaceState(null, '', '/reset-password');
});
afterEach(() => {
  cleanup();
  controller.dispose();
});

async function setup(url = '/reset-password', recovery = true) {
  window.history.replaceState(null, '', url);
  const store = createSessionStore(sessionActions.initializing());
  controller = createSessionController({ auth, network: online, store });
  await controller.start();
  if (recovery)
    act(() => {
      auth.simulateRecoveryLink();
    });
  const view = render(
    <SessionStoreProvider store={store}>
      <AuthServiceProvider auth={auth}>
        <CompleteResetProvider completeReset={(p) => controller.completePasswordReset(p)}>
          <ResetPasswordView />
        </CompleteResetProvider>
      </AuthServiceProvider>
    </SessionStoreProvider>,
  );
  return { user: userEvent.setup(), store, ...view };
}

async function fill(user: ReturnType<typeof userEvent.setup>, password: string, again: string) {
  await user.type(screen.getByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Repeat the new password'), again);
  await user.click(screen.getByRole('button', { name: 'Change password' }));
}

describe('ResetPassword without recovery state', () => {
  it('renders no form and offers a new email and login', async () => {
    await setup('/reset-password', false);
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(screen.getByText('This link is no longer valid')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Request a new email' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
    expect(screen.getByRole('link', { name: 'Log in' }).getAttribute('href')).toBe('/login');
  });

  it('has no axe violations', async () => {
    const { container } = await setup('/reset-password', false);
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe('ResetPassword in recovery state', () => {
  it('shows the form after the recovery event and has no recovery code field', async () => {
    const { store } = await setup();
    expect(store.getState().status).toBe('recovery');
    expect(screen.getByLabelText('New password')).toBeTruthy();
    expect(screen.getByLabelText('Repeat the new password')).toBeTruthy();
    expect(screen.queryByLabelText(/code/i)).toBeNull();
  });

  it('has no axe violations with the form', async () => {
    const { container } = await setup();
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('rejects an invalid password and a mismatch without calling the service', async () => {
    const { user } = await setup();
    await fill(user, 'short', 'short');
    expect(screen.getByText(/Use at least 8 characters/)).toBeTruthy();
    await user.clear(screen.getByLabelText('New password'));
    await user.clear(screen.getByLabelText('Repeat the new password'));
    await fill(user, NEW_PASSWORD, NEW_PASSWORD + 'x');
    expect(screen.getByText(/passwords do not match/)).toBeTruthy();
    expect(auth.calls.some((c) => c.method === 'completePasswordReset')).toBe(false);
  });

  it('changes the password, moves the session state and shows success', async () => {
    const { user, store } = await setup();
    await fill(user, NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText(/Your password has been changed/)).toBeTruthy();
    expect(auth.calls.filter((c) => c.method === 'completePasswordReset')).toHaveLength(1);
    expect(store.getState()).toEqual(sessionActions.authenticated('user-1'));
    expect(document.body.innerHTML).not.toContain(NEW_PASSWORD);
  });

  it('shows a fixed message and keeps the recovery state when the reset fails', async () => {
    auth.failNext('completePasswordReset', 'weak_password');
    const { user, store } = await setup();
    await fill(user, NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText('Choose a stronger password.')).toBeTruthy();
    expect(store.getState().status).toBe('recovery');
    expect(screen.getByLabelText<HTMLInputElement>('New password').value).toBe('');
    expect(document.body.innerHTML).not.toContain(NEW_PASSWORD);
  });

  it('shows the partial-failure message after a network error', async () => {
    auth.failNext('completePasswordReset', 'network');
    const { user } = await setup();
    await fill(user, NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText(/may have been changed/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Request a new email' })).toBeTruthy();
  });

  it('shows the partial-failure message for an unexpected failure', async () => {
    auth.failNext('completePasswordReset', 'unknown');
    const { user } = await setup();
    await fill(user, NEW_PASSWORD, NEW_PASSWORD);
    await waitFor(() => {
      expect(screen.getByText(/may have been changed/)).toBeTruthy();
    });
  });
});

describe('ResetPassword link errors', () => {
  const cases: [string, string][] = [
    ['expired in query', '/reset-password?error=access_denied&error_code=otp_expired'],
    ['invalid in hash', '/reset-password#error=access_denied&error_code=otp_expired'],
    [
      'reused in hash with description',
      '/reset-password#error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    ],
    ['malformed in query', '/reset-password?error_description=%E0%A4%A'],
    ['error only in hash', '/reset-password#error=server_error'],
  ];
  it.each(cases)('%s shows the message, hides the form even in recovery', async (_n, url) => {
    await setup(url);
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(screen.getByText('This link is no longer valid')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Request a new email' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Log in' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('otp_expired');
    expect(document.body.textContent).not.toContain('access_denied');
  });
});
