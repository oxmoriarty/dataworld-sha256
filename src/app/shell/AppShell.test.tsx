// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSessionStore,
  sessionActions,
  SessionStoreProvider,
  type SessionState,
} from '../../state';
import { AppShell } from './AppShell';
import { appNav } from './nav';

beforeEach(() => {
  window.history.replaceState(null, '', '/app');
});
afterEach(cleanup);

function renderShell(variant: 'public' | 'app') {
  return render(
    <AppShell variant={variant}>
      <h1>Page title</h1>
      <p>Content</p>
    </AppShell>,
  );
}

describe('AppShell', () => {
  it('renders landmarks, branding and the header placeholders in the app variant', () => {
    renderShell('app');
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Data World' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /World: none selected/ })).toBeTruthy();
    expect(
      screen.getAllByRole('status').some((s) => s.textContent.includes('Sync: not connected')),
    ).toBe(true);
    expect(screen.getByText('Wallet: not connected')).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Application' });
    expect(nav.querySelectorAll('a')).toHaveLength(appNav.length);
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('omits workspace placeholders and application navigation in the public variant', () => {
    renderShell('public');
    expect(screen.queryByText('Wallet: not connected')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Application' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Log in' })).toBeTruthy();
  });

  it('has a logical keyboard focus order: skip link, brand, controls, navigation', async () => {
    const user = userEvent.setup();
    renderShell('app');
    const order: string[] = [];
    for (let i = 0; i < 3 + appNav.length; i += 1) {
      await user.tab();
      order.push((document.activeElement as HTMLElement).textContent.trim());
    }
    expect(order).toEqual([
      'Skip to main content',
      'Data World',
      'World: none selected',
      ...appNav.map((item) => item.label),
    ]);
  });

  it.each(['public', 'app'] as const)(
    'has a footer link to the privacy notice (%s variant)',
    (variant) => {
      renderShell(variant);
      const footer = screen.getByRole('contentinfo');
      const link = footer.querySelector('a');
      expect(link?.textContent).toBe('Privacy notice');
      expect(link?.getAttribute('href')).toBe('/privacy');
    },
  );

  it('moves focus to main from the skip link without trapping focus', async () => {
    const user = userEvent.setup();
    renderShell('public');
    await user.tab();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('main'));
    await user.tab();
    expect(document.activeElement).not.toBe(screen.getByRole('main'));
  });

  it.each(['public', 'app'] as const)('has no axe violations (%s variant)', async (variant) => {
    const { container } = renderShell(variant);
    // jsdom has no layout engine, so axe cannot compute colours. Contrast is asserted in theme.test.ts.
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe('AppShell session banner and logout controls', () => {
  function renderWith(state: SessionState) {
    return render(
      <SessionStoreProvider store={createSessionStore(state)}>
        <AppShell variant="app">
          <h1>Page title</h1>
        </AppShell>
      </SessionStoreProvider>,
    );
  }

  it('shows the logout controls in the app variant only', () => {
    renderShell('app');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    cleanup();
    renderShell('public');
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('shows no banner while online and authenticated', () => {
    renderWith(sessionActions.authenticated('u1'));
    expect(screen.queryByText(/You are offline/)).toBeNull();
    expect(screen.queryByText(/Cloud unavailable/)).toBeNull();
  });

  it('explains an offline session without signing out', () => {
    renderWith(sessionActions.authenticatedOffline('u1'));
    expect(screen.getByText(/You are offline\. You stay signed in/)).toBeTruthy();
    expect(screen.queryByText(/Cloud unavailable/)).toBeNull();
  });

  it('says saving needs a connection and promises no copy on this device', () => {
    for (const cloudDown of [false, true]) {
      const { unmount } = renderWith(sessionActions.authenticatedOffline('u1', cloudDown));
      const text = screen.getByText(/You stay signed in/).textContent;
      expect(text).toMatch(/Saving needs (a connection|the service)/);
      expect(text).toMatch(/what is already open stays viewable/);
      expect(text).not.toMatch(/this device|keep working/i);
      unmount();
    }
  });

  it('says Cloud unavailable when the Auth endpoint is failing', () => {
    renderWith(sessionActions.authenticatedOffline('u1', true));
    expect(screen.getByText(/Cloud unavailable\. You stay signed in/)).toBeTruthy();
    expect(screen.queryByText(/You are offline/)).toBeNull();
  });

  it('has no axe violations with the banner', async () => {
    const { container } = renderWith(sessionActions.authenticatedOffline('u1', true));
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
