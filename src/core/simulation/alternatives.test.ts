import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph/buildGraph';
import type { GraphIndex } from '../graph/graphIndex';
import type { Entity, Relationship } from '../model/types';
import { ALTERNATIVES_STRUCTURAL_STATEMENT, findAlternatives } from './alternatives';
import { FORBIDDEN_RESULT_TERMS, findForbiddenTerms } from './forbiddenTerms';
import { propagate } from './propagate';

const FLOW = ['flow'];

/** Entity type is the first letter of the key, so "s1" and "s2" are the same type. */
const ent = (key: string): Entity => ({
  key,
  type: key.slice(0, 1),
  typeLabel: key.slice(0, 1),
  name: key,
  attributes: {},
});

/** Edges are "src>dst" or "src>dst:type"; relationship keys are r00, r01, ... */
function graph(keys: string[], edges: string[]): GraphIndex {
  const relationships: Relationship[] = edges.map((e, i) => {
    const [pair = '', type = 'flow'] = e.split(':');
    const [source = '', destination = ''] = pair.split('>');
    return {
      key: `r${String(i).padStart(2, '0')}`,
      type,
      typeLabel: type,
      source,
      destination,
      attributes: {},
    };
  });
  const built = buildGraph({ entities: keys.map(ent), relationships });
  if (!built.ok) throw new Error('invalid test graph');
  return built.value.index;
}

function run(g: GraphIndex, disrupted: string[], flow: readonly string[] = FLOW) {
  return findAlternatives(g, propagate(g, disrupted, flow));
}
const retained = (f: ReturnType<typeof run>) => [...f.retainsUpstreamPath];

describe('findAlternatives fixtures', () => {
  it('diamond: X with two suppliers keeps a path and lists the other supplier', () => {
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x']);
    const f = run(g, ['s1']);
    expect(retained(f)).toEqual([['x', true]]);
    expect(f.substitutes).toEqual([{ disrupted: 's1', downstream: 'x', candidates: ['s2'] }]);
  });

  it('diamond: disrupting the shared root leaves no retained path', () => {
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x']);
    const f = run(g, ['r']);
    expect(retained(f)).toEqual([
      ['s1', false],
      ['s2', false],
      ['x', false],
    ]);
    expect(f.substitutes).toEqual([
      { disrupted: 'r', downstream: 's1', candidates: [] },
      { disrupted: 'r', downstream: 's2', candidates: [] },
    ]);
  });

  it('chain with the middle disrupted: every downstream entity has no retained path', () => {
    const g = graph(['a', 'b', 'c', 'd', 'e'], ['a>b', 'b>c', 'c>d', 'd>e']);
    const f = run(g, ['c']);
    expect(retained(f)).toEqual([
      ['d', false],
      ['e', false],
    ]);
    expect(f.substitutes).toEqual([{ disrupted: 'c', downstream: 'd', candidates: [] }]);
  });

  it('a disrupted source is not a usable source', () => {
    const g = graph(['a', 'b', 'c'], ['a>c', 'b>c']);
    expect(retained(run(g, ['a']))).toEqual([['c', true]]);
    const solo = graph(['a', 'c'], ['a>c']);
    expect(retained(run(solo, ['a']))).toEqual([['c', false]]);
  });

  it('cycle: entities no source reaches have no retained path', () => {
    const g = graph(['a', 'b', 'c'], ['a>b', 'b>c', 'c>a']);
    const f = run(g, ['a']);
    expect(retained(f)).toEqual([
      ['b', false],
      ['c', false],
    ]);
  });

  it('cycle fed by a source keeps a path around a disrupted cycle member', () => {
    const g = graph(['s', 'a', 'b', 'c'], ['s>a', 's>b', 'a>b', 'b>c', 'c>a']);
    const f = run(g, ['a']);
    expect(retained(f)).toEqual([
      ['b', true],
      ['c', true],
    ]);
  });

  it('disconnected entities are neither affected nor reported', () => {
    const g = graph(['a', 'b', 'x', 'y'], ['a>b', 'x>y']);
    const f = run(g, ['a']);
    expect(retained(f)).toEqual([['b', false]]);
  });

  it('fan-out: each leaf is a separate pair with no candidates', () => {
    const g = graph(['a', 'x', 'y', 'z'], ['a>z', 'a>y', 'a>x']);
    const f = run(g, ['a']);
    expect(f.substitutes.map((s) => s.downstream)).toEqual(['x', 'y', 'z']);
    expect(f.substitutes.every((s) => s.candidates.length === 0)).toBe(true);
  });

  it('multiple disrupted: candidates never include a disrupted entity', () => {
    const g = graph(['r', 's1', 's2', 's3', 'x'], ['r>s1', 'r>s2', 'r>s3', 's1>x', 's2>x', 's3>x']);
    const f = run(g, ['s2', 's1']);
    expect(f.substitutes).toEqual([
      { disrupted: 's1', downstream: 'x', candidates: ['s3'] },
      { disrupted: 's2', downstream: 'x', candidates: ['s3'] },
    ]);
    expect(retained(f)).toEqual([['x', true]]);
  });

  it('candidates must share the type of D and be distinct', () => {
    const g = graph(['s1', 's2', 'm1', 'x'], ['s1>x', 's2>x', 's2>x', 'm1>x']);
    const f = run(g, ['s1']);
    expect(f.substitutes).toEqual([{ disrupted: 's1', downstream: 'x', candidates: ['s2'] }]);
  });

  it('a disrupted downstream entity X gets no substitute pair', () => {
    const g = graph(['s1', 's2', 'x'], ['s1>x', 's2>x']);
    const f = run(g, ['s1', 'x']);
    expect(f.substitutes).toEqual([]);
  });

  it('non-flow relationship types are ignored', () => {
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x:other']);
    const f = run(g, ['s1']);
    expect(f.substitutes).toEqual([{ disrupted: 's1', downstream: 'x', candidates: [] }]);
    expect(retained(f)).toEqual([['x', false]]);
    const both = run(g, ['s1'], ['flow', 'other']);
    expect(retained(both)).toEqual([['x', true]]);
  });

  it('a sink or unknown key yields empty findings', () => {
    const g = graph(['a', 'b'], ['a>b']);
    expect(run(g, ['b']).substitutes).toEqual([]);
    expect(run(g, ['zz']).retainsUpstreamPath.size).toBe(0);
  });

  it('is deterministic under permutation of the disrupted input', () => {
    const g = graph(
      ['r', 's1', 's2', 's3', 'x', 'y'],
      ['r>s1', 'r>s2', 'r>s3', 's1>x', 's2>x', 's3>y', 'x>y'],
    );
    const a = run(g, ['s1', 's2', 's3']);
    const b = run(g, ['s3', 's1', 's2', 's1']);
    expect(b).toEqual(a);
  });
});

describe('findAlternatives oracle', () => {
  it('matches brute-force reachability on random graphs', () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.constantFrom(...keys), fc.constantFrom(...keys)), {
          selector: ([s, d]) => `${s}>${d}`,
          maxLength: 15,
        }),
        fc.subarray(keys),
        (pairs, disrupted) => {
          const g = graph(
            keys,
            pairs.map(([s, d]) => `${s}>${d}`),
          );
          const f = run(g, disrupted);
          const down = new Set(disrupted);
          const sources = keys.filter((k) => !down.has(k) && !pairs.some(([, d]) => d === k));
          const seen = new Set(sources);
          for (let changed = true; changed;) {
            changed = false;
            for (const [s, d] of pairs) {
              if (seen.has(s) && !down.has(d) && !seen.has(d)) {
                seen.add(d);
                changed = true;
              }
            }
          }
          for (const [k, v] of f.retainsUpstreamPath) expect(v).toBe(seen.has(k));
        },
      ),
    );
  });
});

describe('forbidden wording', () => {
  it('statement and structural text avoid the forbidden terms', () => {
    expect(findForbiddenTerms(ALTERNATIVES_STRUCTURAL_STATEMENT)).toEqual([]);
    const g = graph(['r', 's1', 's2', 'x'], ['r>s1', 'r>s2', 's1>x', 's2>x']);
    const f = run(g, ['s1']);
    expect(findForbiddenTerms(f.statement)).toEqual([]);
    expect(f.statement).toContain('does not encode capacity, lead time, qualification');
  });

  it('the scanner matches whole words case-insensitively', () => {
    expect(findForbiddenTerms('Backup and GUARANTEED  Redundancy, a delay')).toEqual([
      'delay',
      'backup',
      'guaranteed redundancy',
    ]);
    expect(findForbiddenTerms('closely, costly, slosh')).toEqual([]);
    expect(FORBIDDEN_RESULT_TERMS).toHaveLength(7);
  });

  it('the scanner matches plurals and inflections but not unrelated words', () => {
    expect(
      findForbiddenTerms('delays, costs, losses, shortages, backups, delayed, revenues'),
    ).toEqual(['shortage', 'loss', 'delay', 'revenue', 'cost', 'backup']);
    expect(findForbiddenTerms('delaying costed')).toEqual(['delay', 'cost']);
    expect(findForbiddenTerms('lost or losing')).toEqual(['loss']);
    expect(findForbiddenTerms('cost-free')).toEqual(['cost']);
    expect(findForbiddenTerms('costly, closely, glossy, delayer, backups-free')).toEqual([
      'backup',
    ]);
  });
});
