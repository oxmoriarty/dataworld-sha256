// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAuthService } from '../../testing/auth';
import { AuthServiceProvider } from '../auth/AuthServiceContext';
import { clearHandoff, getPendingEmail, setVerifiedHandoff } from '../auth/pendingEmail';
import LoginView from './Login';

afterEach(() => {
  cleanup();
  clearHandoff();
});

describe('Login verified banner', () => {
  it('is hidden for a bare ?verified=1 link', () => {
    window.history.replaceState(null, '', '/login?verified=1');
    render(<LoginView />);
    expect(screen.queryByText(/Email verified/)).toBeNull();
  });

  it('is shown when the user came from the Verify screen', () => {
    setVerifiedHandoff(true);
    window.history.replaceState(null, '', '/login?verified=1');
    render(<LoginView />);
    expect(screen.getByText(/Email verified/)).toBeTruthy();
  });
});

describe('Login form', () => {
  let auth: FakeAuthService;
  beforeEach(() => {
    auth = new FakeAuthService();
    window.history.replaceState(null, '', '/login');
  });

  function setup() {
    render(
      <AuthServiceProvider auth={auth}>
        <LoginView />
      </AuthServiceProvider>,
    );
    return userEvent.setup();
  }

  async function fill(user: ReturnType<typeof userEvent.setup>, email: string, password: string) {
    await user.type(screen.getByLabelText('Email address'), email);
    await user.type(screen.getByLabelText('Password'), password);
    await user.click(screen.getByRole('button', { name: 'Log in' }));
  }

  it('logs in through AuthService.login with the trimmed address and clears the password', async () => {
    const login = vi.spyOn(auth, 'login');
    const user = setup();
    await fill(user, ' a@example.test ', 'secret-pass');
    expect(login).toHaveBeenCalledExactlyOnceWith('a@example.test', 'secret-pass');
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
    });
  });

  it('validates before calling the service', async () => {
    const login = vi.spyOn(auth, 'login');
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByText(/Enter your email address/)).toBeTruthy();
    await user.type(screen.getByLabelText('Email address'), 'a@example.test');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByText(/Enter your password/)).toBeTruthy();
    expect(login).not.toHaveBeenCalled();
  });

  it('shows the same message whichever credential was wrong', async () => {
    const user = setup();
    auth.failNext('login', 'invalid_credentials');
    await fill(user, 'nobody@example.test', 'wrong-pass');
    const first = (await screen.findByText('The email or password is not correct.')).textContent;
    cleanup();
    auth = new FakeAuthService();
    const second = setup();
    auth.failNext('login', 'invalid_credentials');
    await fill(second, 'a@example.test', 'other-wrong');
    expect((await screen.findByText(/not correct/)).textContent).toBe(first);
  });

  it('sends an unverified account to the verification screen with the address handed over', async () => {
    const user = setup();
    auth.failNext('login', 'email_not_confirmed');
    await fill(user, 'new@example.test', 'secret-pass');
    await waitFor(() => {
      expect(window.location.pathname).toBe('/verify-email');
    });
    expect(getPendingEmail()).toBe('new@example.test');
  });

  it('ignores a second submit while the first is pending', async () => {
    let release: () => void = () => undefined;
    const login = vi.spyOn(auth, 'login').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, value: { status: 'signed_in', userId: 'u' } });
          };
        }),
    );
    const user = setup();
    await user.type(screen.getByLabelText('Email address'), 'a@example.test');
    await user.type(screen.getByLabelText('Password'), 'secret-pass{Enter}{Enter}');
    expect(login).toHaveBeenCalledTimes(1);
    release();
  });

  it('shows Cloud unavailable when the service cannot be reached', async () => {
    const user = setup();
    auth.failNext('login', 'cloud_unavailable');
    await fill(user, 'a@example.test', 'secret-pass');
    expect(await screen.findByText(/Cloud unavailable/)).toBeTruthy();
  });

  it('shows Cloud unavailable with the default (unconfigured) service', async () => {
    cleanup();
    render(<LoginView />);
    const user = userEvent.setup();
    await fill(user, 'a@example.test', 'secret-pass');
    expect(await screen.findByText(/Cloud unavailable/)).toBeTruthy();
  });

  it('links to forgot-password and register', () => {
    setup();
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create an account' })).toBeTruthy();
  });

  it('shows the lock notice for an expired session and keeps the way back to login', () => {
    window.history.replaceState(null, '', '/login?reason=expired&next=%2Fapp');
    setup();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Your session has expired' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy();
  });

  it('has no axe violations', async () => {
    window.history.replaceState(null, '', '/login?reason=expired');
    setup();
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
