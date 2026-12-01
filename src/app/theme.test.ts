import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

function token(name: string): string {
  const match = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css);
  if (!match?.[1]) {
    throw new Error(`Missing token ${name}`);
  }
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(token(a)), luminance(token(b))].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

describe('theme contrast (WCAG AA)', () => {
  const text: [string, string][] = [
    ['fg', 'surface'],
    ['fg-muted', 'surface'],
    ['fg-muted', 'surface-subtle'],
    ['accent', 'surface'],
    ['accent-hover', 'surface'],
    ['fg-inverse', 'canvas-900'],
    ['fg-inverse', 'canvas-950'],
    ['fg-inverse-muted', 'canvas-900'],
    ['fg-inverse-muted', 'canvas-700'],
    ['fg-inverse', 'canvas-700'],
    ['fg-inverse', 'accent'],
    ['accent-on-dark', 'canvas-900'],
  ];
  it.each(text)('text %s on %s is at least 4.5:1', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  const ui: [string, string][] = [
    ['focus', 'surface'],
    ['focus-on-dark', 'canvas-900'],
    ['border-on-dark', 'canvas-900'],
  ];
  it.each(ui)('indicator %s on %s is at least 3:1', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(3);
  });
});
