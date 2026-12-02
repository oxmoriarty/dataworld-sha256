import {
  Anchor,
  Boxes,
  Building2,
  Cpu,
  Factory,
  Globe,
  Package,
  Ship,
  Store,
  Truck,
  Warehouse,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * Fixed entity-type palette (R-4.7). `ink` colours icons and borders, `tint` fills the node. Labels
 * use the fg token on the tint (at least 4.5:1) and ink is an indicator (at least 3:1) on both the
 * tint and white; palette.test.ts asserts both. Colour is never the only signal: every node also
 * shows the type icon and the type label.
 */
export interface PaletteColor {
  readonly ink: string;
  readonly tint: string;
}

export const PALETTE_COLORS: readonly PaletteColor[] = [
  { ink: '#1d4ed8', tint: '#eff6ff' },
  { ink: '#047857', tint: '#ecfdf5' },
  { ink: '#b45309', tint: '#fffbeb' },
  { ink: '#6d28d9', tint: '#f5f3ff' },
  { ink: '#be123c', tint: '#fff1f2' },
  { ink: '#0e7490', tint: '#ecfeff' },
  { ink: '#4d7c0f', tint: '#f7fee7' },
  { ink: '#a21caf', tint: '#fdf4ff' },
];

/** Eleven icons against eight colours: coprime lengths give 88 distinct colour and icon pairs. */
export const PALETTE_ICONS: readonly LucideIcon[] = [
  Factory,
  Truck,
  Package,
  Warehouse,
  Store,
  Cpu,
  Boxes,
  Building2,
  Wrench,
  Globe,
  Zap,
];

/** Extra shapes reached only after every colour and icon pair is used. */
const OVERFLOW_ICONS: readonly LucideIcon[] = [Anchor, Ship];

export interface TypeStyle {
  readonly entityType: string;
  readonly label: string;
  readonly color: PaletteColor;
  readonly Icon: LucideIcon;
}

const FALLBACK_COLOR: PaletteColor = { ink: '#475569', tint: '#f8fafc' };

/** Style by position in the sorted list of types, so a type keeps its look for a given world. */
export function styleForIndex(index: number): { color: PaletteColor; Icon: LucideIcon } {
  const color = PALETTE_COLORS[index % PALETTE_COLORS.length] ?? FALLBACK_COLOR;
  const pairs = PALETTE_COLORS.length * PALETTE_ICONS.length;
  const icons = index < pairs ? PALETTE_ICONS : OVERFLOW_ICONS;
  const Icon = icons[index % icons.length] ?? PALETTE_ICONS[0] ?? Factory;
  return { color, Icon };
}

export function buildTypeStyles(
  types: ReadonlyMap<string, string>,
): ReadonlyMap<string, TypeStyle> {
  const keys = [...types.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return new Map(
    keys.map((entityType, i) => [
      entityType,
      { entityType, label: types.get(entityType) ?? entityType, ...styleForIndex(i) },
    ]),
  );
}
