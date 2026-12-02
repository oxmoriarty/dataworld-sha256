// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ok } from '../../core/result';
import type { AuthResult, VerifyOutcome } from '../../services/auth';
import { FakeAuthService } from '../../testing/auth';
import { AuthServiceProvider } from '../auth/AuthServiceContext';
import { clearHandoff, getPendingEmail, setPendingEmail } from '../auth/pendingEmail';
import VerifyEmailView from './VerifyEmail';

/** The double always answers `verified`. This one can answer with a session. */
class SessionFake extends FakeAuthService {
  override verifyEmailCode(): Promise<AuthResult<VerifyOutcome>> {
    const base = super.verifyEmailCode();
    return base.then((result) =>
      result.ok ? ok({ status: 'signed_in' as const, userId: this.nextUserId }) : result,
    );
  }
}

let auth: FakeAuthService;
let verify: MockInstance<FakeAuthService['verifyEmailCode']>;
let resend: MockInstance<FakeAuthService['resendVerification']>;
let fetchSpy: MockInstance;

function setup(options: { fake?: FakeAuthService; email?: string } = {}) {
  auth = options.fake ?? new FakeAuthService();
  verify = vi.spyOn(auth, 'verifyEmailCode');
  resend = vi.spyOn(auth, 'resendVerification');
  setPendingEmail(options.email ?? 'ada@example.com');
  render(
    <AuthServiceProvider auth={auth}>
      <VerifyEmailView />
    </AuthServiceProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  window.history.replaceState(null, '', '/verify-email');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  clearHandoff();
});

const code = () => screen.getByLabelText<HTMLInputElement>('Verification code');
const verifyButton = () => screen.getByRole('button', { name: /^Verify/ });
const resendButton = () => screen.getByRole('button', { name: 'Resend code' });

describe('VerifyEmail', () => {
  it('renders the email context, a one-time-code input and the controls', () => {
    setup();
    expect(screen.getByLabelText<HTMLInputElement>('Email address').value).toBe('ada@example.com');
    expect(code().getAttribute('inputmode')).toBe('numeric');
    expect(code().getAttribute('autocomplete')).toBe('one-time-code');
    expect(resendButton()).toBeTruthy();
    expect(document.body.textContent).toMatch(/spam folder/);
  });

  it('lets the user type the address when none was carried over', async () => {
    const user = setup({ email: '' });
    await user.type(code(), '123456');
    await user.click(verifyButton());
    expect(screen.getByLabelText('Email address').getAttribute('aria-invalid')).toBe('true');
    expect(verify).not.toHaveBeenCalled();
  });

  it('routes to login with a confirmation when the code verifies without a session', async () => {
    const user = setup();
    await user.type(code(), '123 456');
    await user.click(verifyButton());
    await waitFor(() => {
      expect(window.location.pathname).toBe('/login');
    });
    expect(window.location.search).toBe('?verified=1');
    expect(verify).toHaveBeenCalledWith('ada@example.com', '123456');
  });

  it('follows the session store when the code signs the user in', async () => {
    const user = setup({ fake: new SessionFake() });
    await user.type(code(), '123456');
    await user.click(verifyButton());
    expect((await screen.findAllByRole('status'))[0]?.textContent).toContain(
      'Email verified. Signing you in.',
    );
    expect(window.location.pathname).toBe('/verify-email');
  });

  // AuthFailureKind has one invalid_code for wrong, expired and reused codes, so one message
  // covers all three. Separate messages need a finer failure kind from the service (P15.10).
  it('shows the invalid-code message and keeps focus on the code', async () => {
    auth = new FakeAuthService();
    auth.failNext('verifyEmailCode', 'invalid_code');
    const user = setup({ fake: auth });
    await user.type(code(), '654321');
    await user.click(verifyButton());
    const message = await screen.findByText(/The code is not valid or has expired\./);
    expect(message.textContent).toContain('request a new code');
    expect(code().getAttribute('aria-invalid')).toBe('true');
    expect(code().getAttribute('aria-describedby')).toContain(message.id);
    expect(document.activeElement).toBe(code());
    expect(window.location.pathname).toBe('/verify-email');
  });

  it.each([
    ['rate_limited', 'Too many attempts. Wait a moment and try again.'],
    ['network', 'No connection. Check your network and try again.'],
    ['cloud_unavailable', 'Cloud unavailable. The service may be paused or down.'],
  ] as const)('shows the %s message on verify', async (kind, text) => {
    auth = new FakeAuthService();
    auth.failNext('verifyEmailCode', kind);
    const user = setup({ fake: auth });
    await user.type(code(), '123456');
    await user.click(verifyButton());
    expect(await screen.findByText(text)).toBeTruthy();
    expect(code().getAttribute('aria-invalid')).toBeNull();
  });

  it('clears the pending email after a successful verification', async () => {
    const user = setup();
    await user.type(code(), '123456');
    await user.click(verifyButton());
    await waitFor(() => {
      expect(window.location.pathname).toBe('/login');
    });
    expect(getPendingEmail()).toBe('');
  });

  it('clears the pending email when the session changes', () => {
    setup();
    act(() => {
      auth.emit({ type: 'signed_out' });
    });
    expect(getPendingEmail()).toBe('');
  });

  it('gives the form back when the session store does not follow a signed_in outcome', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    setup({ fake: new SessionFake() });
    await act(async () => {
      fireEvent.change(code(), { target: { value: '123456' } });
      fireEvent.click(verifyButton());
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(code().hasAttribute('disabled')).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(code().hasAttribute('disabled')).toBe(false);
    expect(screen.getByText(/sign-in did not finish/)).toBeTruthy();
  });

  it('keeps the resend cooldown when the screen is left and opened again', async () => {
    const user = setup();
    await user.click(resendButton());
    await screen.findByText(/A new code was requested/);
    cleanup();
    render(
      <AuthServiceProvider auth={auth}>
        <VerifyEmailView />
      </AuthServiceProvider>,
    );
    expect(resendButton().hasAttribute('disabled')).toBe(true);
  });

  it('validates the code format before calling the service', async () => {
    const user = setup();
    await user.click(verifyButton());
    expect(screen.getByText(/Enter the code from the email/)).toBeTruthy();
    await user.type(code(), '12ab');
    await user.click(verifyButton());
    expect(screen.getByText(/The code has 6 digits/)).toBeTruthy();
    expect(verify).not.toHaveBeenCalled();
  });

  it('prevents duplicate verification', async () => {
    let release: (() => void) | undefined;
    const user = setup();
    verify.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, value: { status: 'verified' } });
          };
        }),
    );
    await user.type(code(), '123456{Enter}');
    expect(verifyButton().hasAttribute('disabled')).toBe(true);
    await user.click(verifyButton());
    expect(verify).toHaveBeenCalledTimes(1);
    await act(async () => {
      release?.();
      await Promise.resolve();
    });
  });

  it('resends, shows a visible cooldown and does not claim delivery', async () => {
    const user = setup();
    await user.click(resendButton());
    await screen.findByText(/A new code was requested/);
    expect(resend).toHaveBeenCalledWith('ada@example.com');
    expect(document.body.textContent).not.toMatch(/\bsent\b|delivered/i);
    expect(resendButton().hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/You can request another code in \d+ s\./)).toBeTruthy();
    await user.click(resendButton());
    expect(resend).toHaveBeenCalledTimes(1);
  });

  const clickResend = async () => {
    await act(async () => {
      fireEvent.click(resendButton());
      await vi.advanceTimersByTimeAsync(0);
    });
  };

  it('counts down 60 seconds, then allows another resend', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    setup();
    await clickResend();
    expect(screen.getByText('You can request another code in 60 s.')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText('You can request another code in 30 s.')).toBeTruthy();
    expect(resendButton().hasAttribute('disabled')).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(resendButton().hasAttribute('disabled')).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.queryByText(/You can request another code/)).toBeNull();
    expect(resendButton().hasAttribute('disabled')).toBe(false);
    await clickResend();
    expect(resend).toHaveBeenCalledTimes(2);
  });

  it('shows the rate limit on resend and starts the cooldown', async () => {
    auth = new FakeAuthService();
    auth.failNext('resendVerification', 'rate_limited');
    const user = setup({ fake: auth });
    await user.click(resendButton());
    expect(await screen.findByText('Too many attempts. Wait a moment and try again.')).toBeTruthy();
    expect(resendButton().hasAttribute('disabled')).toBe(true);
  });

  it('allows an immediate retry after a network failure on resend', async () => {
    auth = new FakeAuthService();
    auth.failNext('resendVerification', 'network');
    const user = setup({ fake: auth });
    await user.click(resendButton());
    expect(
      await screen.findByText('No connection. Check your network and try again.'),
    ).toBeTruthy();
    expect(resendButton().hasAttribute('disabled')).toBe(false);
  });

  it('shows the cloud-unavailable message on resend', async () => {
    auth = new FakeAuthService();
    auth.failNext('resendVerification', 'cloud_unavailable');
    const user = setup({ fake: auth });
    await user.click(resendButton());
    expect(
      await screen.findByText('Cloud unavailable. The service may be paused or down.'),
    ).toBeTruthy();
  });

  it('is usable with the keyboard', async () => {
    const user = setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('Email address'));
    await user.tab();
    expect(document.activeElement).toBe(code());
    await user.keyboard('123456');
    await user.tab();
    expect(document.activeElement).toBe(verifyButton());
    await user.tab();
    expect(document.activeElement).toBe(resendButton());
    await user.keyboard('{Enter}');
    await screen.findByText(/A new code was requested/);
  });

  it('has no wallet text and makes no requests', async () => {
    const user = setup();
    await user.type(code(), '123456');
    await user.click(verifyButton());
    await waitFor(() => {
      expect(window.location.pathname).toBe('/login');
    });
    expect(document.body.textContent).not.toMatch(/wallet|metamask/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('has no axe violations idle, with an error and with a notice', async () => {
    auth = new FakeAuthService();
    auth.failNext('verifyEmailCode', 'invalid_code');
    const user = setup({ fake: auth });
    const run = () =>
      axe.run(document.body, {
        rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
      });
    expect((await run()).violations).toEqual([]);
    await user.type(code(), '123456');
    await user.click(verifyButton());
    await screen.findByText(/not valid or has expired/);
    expect((await run()).violations).toEqual([]);
    await user.click(resendButton());
    await screen.findByText(/A new code was requested/);
    expect((await run()).violations).toEqual([]);
  });
});
