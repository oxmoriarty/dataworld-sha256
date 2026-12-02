import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildTypeStyles, PALETTE_COLORS, PALETTE_ICONS } from './palette';

function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}
function ratio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const css = readFileSync(new URL('../../../index.css', import.meta.url), 'utf8');
const FG = /--color-fg:\s*(#[0-9a-f]{6})/i.exec(css)?.[1] ?? '';
const WHITE = '#ffffff';

describe('explorer palette', () => {
  it.each(PALETTE_COLORS.map((c, i) => [i, c] as const))(
    'colour %i: label at least 4.5:1, indicator at least 3:1',
    (_i, c) => {
      expect(ratio(FG, c.tint)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(c.ink, c.tint)).toBeGreaterThanOrEqual(3);
      expect(ratio(c.ink, WHITE)).toBeGreaterThanOrEqual(3);
    },
  );

  it('reads the fg token for labels', () => {
    expect(FG).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('gives distinct colour and icon pairs for every type up to the palette product', () => {
    const n = PALETTE_COLORS.length * PALETTE_ICONS.length;
    const types = new Map(
      Array.from({ length: n }, (_, i) => [`t${String(i).padStart(3, '0')}`, 'x']),
    );
    const pairs = new Set(
      [...buildTypeStyles(types).values()].map(
        (s) => `${s.color.ink}|${String(PALETTE_ICONS.indexOf(s.Icon))}`,
      ),
    );
    expect(pairs.size).toBe(n);
  });

  it('cycles beyond the palette without failing', () => {
    const types = new Map(
      Array.from({ length: 200 }, (_, i) => [`t${String(i).padStart(3, '0')}`, 'x']),
    );
    expect(buildTypeStyles(types).size).toBe(200);
  });

  it('is stable regardless of insertion order', () => {
    const a = buildTypeStyles(
      new Map([
        ['b', 'B'],
        ['a', 'A'],
      ]),
    );
    const b = buildTypeStyles(
      new Map([
        ['a', 'A'],
        ['b', 'B'],
      ]),
    );
    expect(a.get('a')?.color).toEqual(b.get('a')?.color);
  });
});
