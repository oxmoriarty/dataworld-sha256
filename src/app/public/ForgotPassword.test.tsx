// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAuthService } from '../../testing/auth';
import { AuthServiceProvider } from '../auth/AuthServiceContext';
import ForgotPasswordView from './ForgotPassword';

let auth: FakeAuthService;
beforeEach(() => {
  auth = new FakeAuthService();
  window.history.replaceState(null, '', '/forgot-password');
});
afterEach(cleanup);

function setup() {
  const view = render(
    <AuthServiceProvider auth={auth}>
      <ForgotPasswordView />
    </AuthServiceProvider>,
  );
  return { user: userEvent.setup(), ...view };
}

async function submit(user: ReturnType<typeof userEvent.setup>, email: string) {
  await user.type(screen.getByLabelText('Email address'), email);
  await user.click(screen.getByRole('button', { name: 'Send reset email' }));
}

const UNIFORM = /If an account exists, you will receive an email/;

describe('ForgotPassword', () => {
  it('validates the address before calling the service', async () => {
    const request = vi.spyOn(auth, 'requestPasswordReset');
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Send reset email' }));
    expect(screen.getByText(/Enter your email address/)).toBeTruthy();
    await user.type(screen.getByLabelText('Email address'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Send reset email' }));
    expect(screen.getByText(/Enter a valid email address/)).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('shows the same message for a known and an unknown address', async () => {
    const request = vi.spyOn(auth, 'requestPasswordReset');
    auth.existingEmails.add('known@example.test');
    const { user } = setup();
    await submit(user, ' known@example.test ');
    const known = (await screen.findByText(UNIFORM)).textContent;
    expect(request).toHaveBeenCalledExactlyOnceWith('known@example.test');
    cleanup();
    auth = new FakeAuthService();
    const second = setup();
    await submit(second.user, 'unknown@example.test');
    expect((await screen.findByText(UNIFORM)).textContent).toBe(known);
  });

  it.each([
    ['network', 'No connection. Check your network and try again.'],
    ['cloud_unavailable', 'Cloud unavailable. The service may be paused or down.'],
    ['rate_limited', 'Too many attempts. Wait a moment and try again.'],
  ] as const)('maps %s to a fixed message without the uniform claim', async (kind, message) => {
    auth.failNext('requestPasswordReset', kind);
    const { user } = setup();
    await submit(user, 'a@example.test');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText(UNIFORM)).toBeNull();
  });

  it('shows a generic message for any other failure', async () => {
    auth.failNext('requestPasswordReset', 'invalid_credentials');
    const { user } = setup();
    await submit(user, 'a@example.test');
    expect(await screen.findByText('Something went wrong. Try again.')).toBeTruthy();
  });

  it('ignores a second submit while a request is in flight', async () => {
    let release: () => void = () => undefined;
    const request = vi.spyOn(auth, 'requestPasswordReset').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, value: undefined });
          };
        }),
    );
    const { user } = setup();
    await submit(user, 'a@example.test');
    const button = screen.getByRole('button', { name: 'Sending' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.click(button);
    expect(request).toHaveBeenCalledOnce();
    release();
    await waitFor(() => {
      expect(screen.getByText(UNIFORM)).toBeTruthy();
    });
  });

  it('links back to login', () => {
    setup();
    expect(screen.getByRole('link', { name: 'Back to log in' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it('has no axe violations', async () => {
    const { container } = setup();
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
