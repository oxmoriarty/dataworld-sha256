// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { FakeAuthService } from '../../testing/auth';
import { AuthServiceProvider } from '../auth/AuthServiceContext';
import { getPendingEmail, setPendingEmail, setResendDeadline } from '../auth/pendingEmail';
import RegisterView from './Register';

let auth: FakeAuthService;
let register: MockInstance<FakeAuthService['register']>;
let fetchSpy: MockInstance;

beforeEach(() => {
  auth = new FakeAuthService();
  register = vi.spyOn(auth, 'register');
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  setPendingEmail('');
  setResendDeadline(0);
  window.history.replaceState(null, '', '/register');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function setup(options: { fake?: FakeAuthService } = {}) {
  if (options.fake) {
    auth = options.fake;
    register = vi.spyOn(auth, 'register');
  }
  render(
    <AuthServiceProvider auth={auth}>
      <RegisterView />
    </AuthServiceProvider>,
  );
  return userEvent.setup();
}

const dump = (storage: Storage) =>
  Object.keys(storage)
    .map((key) => `${key}=${storage.getItem(key) ?? ''}`)
    .join(';');

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  values: Partial<Record<'name' | 'email' | 'password' | 'confirm', string>> = {},
) {
  const v = {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    password: 'correct horse',
    confirm: 'correct horse',
    ...values,
  };
  if (v.name) await user.type(field('Full name'), v.name);
  if (v.email) await user.type(field('Email address'), v.email);
  if (v.password) await user.type(field('Password'), v.password);
  if (v.confirm) await user.type(field('Confirm password'), v.confirm);
}

const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Create account' }));

describe('Register', () => {
  it('registers and shows the check-your-email outcome without claiming delivery', async () => {
    const user = setup();
    await fill(user, { name: '  Ada Lovelace  ' });
    await submit(user);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith({
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      password: 'correct horse',
    });
    expect(document.body.textContent).not.toMatch(/has been sent|was sent|we sent/i);
    expect(screen.getByRole('link', { name: 'Enter your verification code' })).toBeTruthy();
    expect(getPendingEmail()).toBe('ada@example.com');
    expect(window.location.search).toBe('');
    expect(document.body.textContent).not.toContain('correct horse');
  });

  it('shows the same outcome for an existing address (the service answers uniformly)', async () => {
    const user = setup();
    await fill(user, { email: 'new@example.com' });
    await submit(user);
    const fresh = (await screen.findByRole('status')).textContent.replace('new@', 'x@');
    cleanup();

    const fake = new FakeAuthService();
    fake.existingEmails.add('existing@example.com');
    const second = setup({ fake });
    await fill(second, { email: 'existing@example.com' });
    await submit(second);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(screen.getByRole('status').textContent.replace('existing@', 'x@')).toBe(fresh);
    expect(screen.queryByText(/already (registered|exists|in use)/i)).toBeNull();
  });

  it('shows only the fixed message when registration is rate limited', async () => {
    const fake = new FakeAuthService();
    fake.failNext('register', 'rate_limited');
    const user = setup({ fake });
    await fill(user, {});
    await submit(user);
    const alert = await screen.findByText('Too many attempts. Wait a moment and try again.');
    expect(alert).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Check your email' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe(
      'Too many attempts. Wait a moment and try again.',
    );
  });

  it.each([
    ['an empty name', { name: '' }, 'Full name', 'Enter your full name.'],
    ['a blank name', { name: '   ' }, 'Full name', 'Enter your full name.'],
    [
      'an invalid email',
      { email: 'not-an-email' },
      'Email address',
      'Enter a valid email address.',
    ],
    ['a missing email', { email: '' }, 'Email address', 'Enter your email address.'],
    ['a missing password', { password: '', confirm: '' }, 'Password', 'Enter a password.'],
    [
      'a weak password',
      { password: 'short', confirm: 'short' },
      'Password',
      'Use at least 8 characters.',
    ],
    [
      'a too long password',
      { password: 'a'.repeat(73), confirm: 'a'.repeat(73) },
      'Password',
      'Use at most 72 characters.',
    ],
    [
      'a mismatch',
      { confirm: 'different horse' },
      'Confirm password',
      'The passwords do not match.',
    ],
  ])('rejects %s per field, without calling the service', async (_n, values, label, message) => {
    const user = setup();
    await fill(user, values);
    await submit(user);
    const input = field(label);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    const text = describedBy
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(text).toContain(message);
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('alert').textContent).toMatch(/need(s)? attention/);
    expect(register).not.toHaveBeenCalled();
  });

  it('focuses the first invalid field when several are invalid', async () => {
    const user = setup();
    await submit(user);
    expect(document.activeElement).toBe(field('Full name'));
    expect(screen.getByRole('alert').textContent).toContain('4 fields need attention.');
  });

  it('shows the fixed network message and keeps the form for a retry', async () => {
    auth.failNext('register', 'network');
    const user = setup();
    await fill(user);
    await submit(user);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'No connection. Check your network and try again.',
    );
    expect(screen.queryByRole('heading', { name: 'Check your email' })).toBeNull();
    expect(field('Full name').value).toBe('Ada Lovelace');
    await submit(user);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
  });

  it('shows the fixed message when the cloud is unavailable', async () => {
    auth.failNext('register', 'cloud_unavailable');
    const user = setup();
    await fill(user);
    await submit(user);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Cloud unavailable. The service may be paused or down.',
    );
  });

  it('prevents duplicate submission while a request is pending', async () => {
    let release: (() => void) | undefined;
    register.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, value: { status: 'check_email' } });
          };
        }),
    );
    const user = setup();
    await fill(user);
    const button = screen.getByRole('button', { name: 'Create account' });
    await user.click(button);
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    await user.type(field('Confirm password'), '{Enter}');
    await user.click(button);
    expect(register).toHaveBeenCalledTimes(1);
    release?.();
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('submits with the keyboard and keeps a sensible tab order', async () => {
    const user = setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /privacy notice/i }));
    await user.tab();
    expect(document.activeElement).toBe(field('Full name'));
    await user.keyboard('Ada');
    await user.tab();
    expect(document.activeElement).toBe(field('Email address'));
    await user.keyboard('ada@example.com');
    await user.tab();
    expect(document.activeElement).toBe(field('Password'));
    await user.keyboard('correct horse');
    await user.tab();
    expect(document.activeElement).toBe(field('Confirm password'));
    await user.keyboard('correct horse{Enter}');
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
  });

  it('links the privacy notice before the form, in a new tab so the entered values are kept', () => {
    setup();
    const link = screen.getByRole('link', { name: /privacy notice/i });
    expect(link.getAttribute('href')).toBe('/privacy');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    const form = screen.getByRole('button', { name: 'Create account' }).closest('form');
    expect(link.compareDocumentPosition(form as Node) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    );
  });

  it('uses password inputs, never persists or exposes the password, and logs nothing', async () => {
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const user = setup();
    expect(field('Password').type).toBe('password');
    expect(field('Confirm password').type).toBe('password');
    await fill(user);
    await submit(user);
    await screen.findByRole('heading', { name: 'Check your email' });
    expect(dump(window.localStorage)).not.toContain('correct horse');
    expect(dump(window.sessionStorage)).not.toContain('correct horse');
    expect(window.location.href).not.toContain('correct');
    for (const spy of [log, warn, error]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('correct horse');
    }
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  });

  it('has no wallet text and makes no requests', async () => {
    const user = setup();
    await fill(user);
    await submit(user);
    await screen.findByRole('heading', { name: 'Check your email' });
    expect(document.body.textContent).not.toMatch(/wallet|metamask|connect/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  async function runAxe() {
    return axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
  }

  it('has no axe violations in the form, with errors, and in the outcome', async () => {
    const user = setup();
    expect((await runAxe()).violations).toEqual([]);
    await submit(user);
    expect((await runAxe()).violations).toEqual([]);
    await fill(user);
    await submit(user);
    await screen.findByRole('heading', { name: 'Check your email' });
    expect((await runAxe()).violations).toEqual([]);
  });

  it('waits for the form to be usable again after a failure', async () => {
    auth.failNext('register', 'unknown');
    const user = setup();
    await fill(user);
    await submit(user);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Create account' }).hasAttribute('disabled')).toBe(
        false,
      );
    });
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong. Try again.');
  });
});
