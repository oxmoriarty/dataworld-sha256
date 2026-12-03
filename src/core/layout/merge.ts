/**
 * Layout merge and compare-and-set rebase (R-4.2 AC5/AC6, R-17.4 AC2 to AC5, design 5.9). Pure:
 * no I/O and no clock. Only manually moved nodes are stored, as entity key to `[x, y]`.
 *
 * - `mergeMoves`: the cloud positions with this device's moves on top. Nodes the device did not
 *   move keep the cloud value. If both devices moved a node, the device's value goes in, and the
 *   write the server accepts later wins for that node.
 * - `writeWithRebase`: the client loop. It writes against the revision it last saw. When the
 *   server reports that the revision moved, it fetches the current layout and writes again with
 *   the same moves, at most 3 attempts in all. Nothing is dropped: after the last failure the
 *   caller still holds its moves.
 * - `differingNodes`: the nodes whose position differs between two layouts, for the
 *   "Restore previous layout" confirmation.
 */
import type { StoredLayout, StoredPositions } from '../model/types';

export const MAX_LAYOUT_ATTEMPTS = 3;

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function own(positions: StoredPositions, key: string): readonly [number, number] | undefined {
  return Object.hasOwn(positions, key) ? positions[key] : undefined;
}

/** Positions with `moves` applied on top of `cloud`. Result keys are sorted by UTF-16 code units. */
export function mergeMoves(cloud: StoredPositions, moves: StoredPositions): StoredPositions {
  const out = Object.create(null) as Record<string, readonly [number, number]>;
  const keys = new Set([...Object.keys(cloud), ...Object.keys(moves)]);
  for (const key of [...keys].sort(byCodeUnit)) {
    const pos = own(moves, key) ?? own(cloud, key);
    if (pos === undefined) continue;
    // defineProperty keeps an own "__proto__" key as data.
    Object.defineProperty(out, key, {
      value: [pos[0] + 0, pos[1] + 0] as const,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out;
}

/** Keys whose position differs between `a` and `b`, or that exist in only one. Sorted. */
export function differingNodes(a: StoredPositions, b: StoredPositions): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys]
    .filter((key) => {
      const p = own(a, key);
      const q = own(b, key);
      if (p === undefined || q === undefined) return p !== q;
      return p[0] !== q[0] || p[1] !== q[1];
    })
    .sort(byCodeUnit);
}

/** What the rebase loop needs from the storage side. */
export interface LayoutWriter<E> {
  /** The stored layout (revision 0 when none). */
  read(): Promise<{ ok: true; value: StoredLayout } | { ok: false; error: E }>;
  /**
   * One compare-and-set write against `revision`. `stale` means another write was accepted first
   * (a revision mismatch); any other failure is `failed`.
   */
  write(
    revision: number,
  ): Promise<
    | { ok: true; value: StoredLayout }
    | { ok: false; stale: true }
    | { ok: false; stale: false; error: E }
  >;
}

export type RebaseOutcome<E> =
  | { readonly kind: 'saved'; readonly layout: StoredLayout; readonly attempts: number }
  /** Every attempt found a newer revision. Show "Layout changed elsewhere. Reload to merge". */
  | { readonly kind: 'changed_elsewhere'; readonly attempts: number }
  | { readonly kind: 'failed'; readonly error: E; readonly attempts: number };

/**
 * Writes against `baseRevision`; on a stale answer reads the current layout and tries again with
 * its revision. The moves are applied by the storage side on top of the stored positions.
 */
export async function writeWithRebase<E>(
  baseRevision: number,
  io: LayoutWriter<E>,
  maxAttempts: number = MAX_LAYOUT_ATTEMPTS,
): Promise<RebaseOutcome<E>> {
  let revision = baseRevision;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const w = await io.write(revision);
    if (w.ok) return { kind: 'saved', layout: w.value, attempts: attempt };
    if (!w.stale) return { kind: 'failed', error: w.error, attempts: attempt };
    if (attempt === maxAttempts) break;
    const current = await io.read();
    if (!current.ok) return { kind: 'failed', error: current.error, attempts: attempt };
    revision = current.value.revision;
  }
  return { kind: 'changed_elsewhere', attempts: maxAttempts };
}
