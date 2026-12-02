// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import PrivacyView from './Privacy';

afterEach(cleanup);

describe('Privacy', () => {
  it('renders without any provider and marks the text as a placeholder', () => {
    render(<PrivacyView />);
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toMatch(/Placeholder/);
  });

  it('makes none of the claims the design forbids', () => {
    const { container } = render(<PrivacyView />);
    const text = container.textContent.toLowerCase();
    expect(text).not.toMatch(/\bis end-to-end encrypted|are end-to-end encrypted/);
    expect(text).not.toMatch(/cannot read|can not read|unable to read/);
    expect(text).not.toMatch(/deleting your data removes your account/);
    expect(text).not.toMatch(/proves? (the )?truth|proof of truth/);
    expect(text).toContain('not end-to-end encrypted');
  });

  it('imports nothing from protected code, state or services', () => {
    const source = readFileSync('src/app/public/Privacy.tsx', 'utf8');
    expect(source).not.toMatch(/^import /m);
  });

  it('has no axe violations', async () => {
    const { container } = render(<PrivacyView />);
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
