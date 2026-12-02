// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearHandoff, setVerifiedHandoff } from '../auth/pendingEmail';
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
