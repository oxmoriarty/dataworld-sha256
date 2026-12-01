// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    expect(screen.getByRole('status').textContent).toContain('Sync: not connected');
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
