import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { StoredLayout, StoredPositions } from '../model/types';
import { differingNodes, mergeMoves, writeWithRebase, type LayoutWriter } from './merge';

type Pos = readonly [number, number];
const p = (x: number, y: number): Pos => [x, y];

describe('mergeMoves', () => {
  it('keeps cloud nodes this device did not move and takes its own moves', () => {
    const merged = mergeMoves({ a: p(1, 1), b: p(2, 2) }, { b: p(9, 9), c: p(3, 3) });
    expect(merged).toEqual({ a: [1, 1], b: [9, 9], c: [3, 3] });
  });

  it('sorts keys by UTF-16 code units and normalizes negative zero', () => {
    const merged = mergeMoves(
      { '\uff5e': p(0, 0) },
      { '\u{1f600}': p(-0, 1), B: p(1, 1), a: p(2, 2) },
    );
    expect(Object.keys(merged)).toEqual(['B', 'a', '\u{1f600}', '\uff5e']);
    expect(Object.is(merged['\u{1f600}']?.[0], 0)).toBe(true);
  });

  it('keeps __proto__ as an ordinary key and never changes a prototype', () => {
    const moves = JSON.parse('{"__proto__": [1, 2]}') as StoredPositions;
    const merged = mergeMoves({}, moves);
    expect(Object.getPrototypeOf(merged)).toBeNull();
    expect(Object.keys(merged)).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('does not read inherited properties', () => {
    const merged = mergeMoves({}, {});
    expect(Object.keys(merged)).toEqual([]);
    const inherited = Object.create({ a: p(1, 1) }) as StoredPositions;
    expect(Object.keys(mergeMoves(inherited, {}))).toEqual([]);
  });

  it('property: unmoved nodes keep cloud values, moved nodes take the device values', () => {
    const pos = fc.tuple(
      fc.integer({ min: -1000, max: 1000 }),
      fc.integer({ min: -1000, max: 1000 }),
    );
    const map = fc.dictionary(
      fc.string({ maxLength: 4 }).filter((k) => k !== '__proto__'),
      pos,
    );
    fc.assert(
      fc.property(map, map, (cloud, moves) => {
        const merged = mergeMoves(cloud, moves);
        for (const k of Object.keys(cloud)) {
          if (!(k in moves)) expect(merged[k]).toEqual(cloud[k]);
        }
        for (const k of Object.keys(moves)) expect(merged[k]).toEqual(moves[k]);
        expect(Object.keys(merged).length).toBe(
          new Set([...Object.keys(cloud), ...Object.keys(moves)]).size,
        );
      }),
    );
  });
});

describe('differingNodes', () => {
  it('lists changed, added and removed nodes, sorted', () => {
    expect(
      differingNodes(
        { a: p(1, 1), b: p(2, 2), c: p(3, 3) },
        { a: p(1, 1), b: p(2, 3), d: p(0, 0) },
      ),
    ).toEqual(['b', 'c', 'd']);
    expect(differingNodes({}, {})).toEqual([]);
  });
});

/** A server that applies the same rules as the database: compare-and-set, trigger-assigned revision. */
function server(initial: StoredPositions = {}) {
  let layout: StoredLayout = {
    worldId: 'w',
    positions: initial,
    revision: Object.keys(initial).length > 0 ? 1 : 0,
  };
  const writes: number[] = [];
  const api = {
    get layout() {
      return layout;
    },
    writes,
    /** A write from another device, accepted at any time. */
    external(moves: StoredPositions) {
      layout = {
        worldId: 'w',
        positions: mergeMoves(layout.positions, moves),
        revision: layout.revision + 1,
        previous: { positions: layout.positions, revision: layout.revision },
      };
    },
    /** The writer of one device holding `moves`. `beforeWrite(n)` runs before attempt n. */
    client(
      moves: StoredPositions,
      beforeWrite: (attempt: number) => void = () => undefined,
    ): LayoutWriter<never> {
      let attempt = 0;
      return {
        read: () => Promise.resolve({ ok: true, value: layout }),
        write: (revision) => {
          attempt += 1;
          beforeWrite(attempt);
          writes.push(revision);
          if (revision !== layout.revision) return Promise.resolve({ ok: false, stale: true });
          layout = {
            worldId: 'w',
            positions: mergeMoves(layout.positions, moves),
            revision: layout.revision + 1,
            previous: { positions: layout.positions, revision: layout.revision },
          };
          return Promise.resolve({ ok: true, value: layout });
        },
      };
    },
  };
  return api;
}

describe('writeWithRebase', () => {
  it('writes at once when the revision is current', async () => {
    const s = server({ a: p(1, 1) });
    const out = await writeWithRebase(1, s.client({ b: p(2, 2) }));
    expect(out).toMatchObject({ kind: 'saved', attempts: 1 });
    expect(s.layout.positions).toEqual({ a: [1, 1], b: [2, 2] });
  });

  it('different nodes moved on two devices: both moves survive', async () => {
    const s = server({ a: p(1, 1) });
    // Device A and device B both last saw revision 1. B saves first.
    expect(await writeWithRebase(1, s.client({ b: p(5, 5) }))).toMatchObject({ kind: 'saved' });
    const out = await writeWithRebase(1, s.client({ c: p(7, 7) }));
    expect(out).toMatchObject({ kind: 'saved', attempts: 2 });
    expect(s.writes).toEqual([1, 1, 2]);
    expect(s.layout.positions).toEqual({ a: [1, 1], b: [5, 5], c: [7, 7] });
    expect(s.layout.revision).toBe(3);
  });

  it('same node moved on two devices: the write accepted later wins, the earlier is recoverable once', async () => {
    const s = server({ a: p(1, 1) });
    await writeWithRebase(1, s.client({ a: p(5, 5) }));
    const out = await writeWithRebase(1, s.client({ a: p(9, 9) }));
    expect(out).toMatchObject({ kind: 'saved', attempts: 2 });
    expect(s.layout.positions).toEqual({ a: [9, 9] });
    expect(s.layout.previous?.positions).toEqual({ a: [5, 5] });
  });

  it('gives up after 3 attempts without writing, and reports changed_elsewhere', async () => {
    const s = server({ a: p(1, 1) });
    // Another device saves between every attempt of this client.
    const out = await writeWithRebase(
      1,
      s.client({ b: p(2, 2) }, () => {
        s.external({ z: p(0, 0) });
      }),
    );
    expect(out).toEqual({ kind: 'changed_elsewhere', attempts: 3 });
    expect(s.layout.positions.b).toBeUndefined();
    expect(s.writes).toHaveLength(3);
  });

  it('succeeds on the third attempt', async () => {
    const s = server({});
    const out = await writeWithRebase(
      0,
      s.client({ b: p(2, 2) }, (n) => {
        if (n < 3) s.external({ ['x' + String(n)]: p(n, n) });
      }),
    );
    expect(out).toMatchObject({ kind: 'saved', attempts: 3 });
    expect(Object.keys(s.layout.positions).sort()).toEqual(['b', 'x1', 'x2']);
  });

  it('stops at a failure that is not a stale revision', async () => {
    const io: LayoutWriter<string> = {
      read: () => Promise.reject(new Error('unused')),
      write: () => Promise.resolve({ ok: false, stale: false, error: 'boom' }),
    };
    expect(await writeWithRebase(0, io)).toEqual({ kind: 'failed', error: 'boom', attempts: 1 });
  });

  it('reports a failed re-read', async () => {
    const io: LayoutWriter<string> = {
      read: () => Promise.resolve({ ok: false, error: 'down' }),
      write: () => Promise.resolve({ ok: false, stale: true }),
    };
    expect(await writeWithRebase(0, io)).toEqual({ kind: 'failed', error: 'down', attempts: 1 });
  });
});
