import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../graph';
import { createAttributes, type Entity, type Relationship, type World } from '../model';
import { computeScenarioResult, findForbiddenTerms } from '../simulation';
import { buildReport, type ImpactReport } from './buildReport';
import { GLOSSARY } from './glossary';
import { summarySentences } from './summary';

const ent = (key: string, type: string): Entity => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  name: `Name ${key}`,
  attributes: createAttributes({}),
});
const rel = (key: string, type: string, source: string, destination: string): Relationship => ({
  key,
  type,
  typeLabel: type.toUpperCase(),
  source,
  destination,
  attributes: createAttributes({}),
});
const mkWorld = (
  entities: Entity[],
  relationships: Relationship[],
  flowTypes: string[],
  isSynthetic = false,
): World => ({
  id: 'w1',
  name: 'Test world',
  sourceLabel: 'Test',
  isSynthetic,
  schemaVersion: 1,
  flowTypes,
  entities,
  relationships,
  createdAt: 0,
  revision: 1,
});

function report(world: World, disrupted: string[], flow = world.flowTypes): ImpactReport {
  const built = buildGraph(world);
  if (!built.ok) throw new Error('bad graph');
  const result = computeScenarioResult(built.value.index, disrupted, flow);
  return buildReport(world, { scenarioId: null, generatedAt: null }, result);
}

function expectCounts(r: ImpactReport): void {
  const c = r.summary.counts;
  expect(c.disrupted).toBe(r.disrupted.length);
  expect(c.unknownDisrupted).toBe(r.unknownDisrupted.length);
  expect(c.affectedEntities).toBe(r.affectedByType.reduce((n, g) => n + g.entities.length, 0));
  expect(c.affectedRelationships).toBe(r.affectedRelationships.length);
  expect(c.dependencyPaths).toBe(r.dependencyPaths.length);
  expect(c.dependencyPaths).toBe(c.affectedEntities);
  expect(r.alternatives.retainsUpstreamPath).toHaveLength(c.affectedEntities);
  expect(r.summary.sentences).toEqual(summarySentences(c));
}

function allText(r: ImpactReport): string[] {
  return [
    ...r.summary.sentences,
    ...r.assumptions,
    ...r.limitations,
    r.alternatives.statement,
    ...r.networkChanges.flatMap((n) => [n.label, n.explanation]),
    ...r.glossary.flatMap((g) => [g.term, g.explanation]),
  ];
}

const chain = mkWorld(
  [ent('a', 'site'), ent('b', 'part'), ent('c', 'part'), ent('d', 'site'), ent('e', 'site')],
  [
    rel('r1', 'supplies', 'a', 'b'),
    rel('r2', 'supplies', 'b', 'c'),
    rel('r3', 'supplies', 'a', 'd'),
    rel('r4', 'audits', 'c', 'e'),
  ],
  ['supplies'],
);

describe('buildReport', () => {
  it('covers the R-7.1 content with deterministic ordering', () => {
    const r = buildReport(
      { ...chain, datasetHash: '0xabc' },
      { scenarioId: 's1', generatedAt: 5 },
      computeScenarioResultFor(chain, ['a', 'zz']),
    );
    expect(r.scenarioId).toBe('s1');
    expect(r.generatedAt).toBe(5);
    expect(r.dataset).toEqual({ name: 'Test world', datasetHash: '0xabc', isSynthetic: false });
    expect(r.disruptionType).toBe('set_state offline');
    expect(r.disrupted.map((d) => [d.key, d.type])).toEqual([['a', 'site']]);
    expect(r.unknownDisrupted).toEqual(['zz']);
    expect(r.affectedByType.map((g) => [g.type, g.entities.map((e) => [e.key, e.hops])])).toEqual([
      [
        'part',
        [
          ['b', 1],
          ['c', 2],
        ],
      ],
      ['site', [['d', 1]]],
    ]);
    expect(r.affectedRelationships.map((x) => x.key)).toEqual(['r1', 'r2', 'r3']);
    expect(r.dependencyPaths.map((p) => p.target)).toEqual(['b', 'c', 'd']);
    expect(r.dependencyPaths[1]).toEqual({
      target: 'c',
      entities: ['a', 'b', 'c'],
      relationships: ['r1', 'r2'],
    });
    expect(r.networkChanges.map((n) => n.label)).toEqual([
      'Entities reachable from a source',
      'Connected groups',
    ]);
    expect(r.limitations.join(' ')).toContain('AUDITS');
    expect(r.summary.sentences.join(' ')).toContain('1 requested entity key is not in the dataset');
    expectCounts(r);
  });

  it('does not read the clock and is repeatable', () => {
    expect(report(chain, ['a'])).toEqual(report(chain, ['a']));
    expect(report(chain, ['a']).generatedAt).toBeNull();
  });

  it('produces a valid report that says so for zero affected entities', () => {
    const r = report(chain, ['e']);
    expect(r.affectedByType).toEqual([]);
    expect(r.affectedRelationships).toEqual([]);
    expect(r.dependencyPaths).toEqual([]);
    expect(r.summary.sentences.join(' ')).toContain('no entity is affected');
    expect(r.disrupted).toHaveLength(1);
    expectCounts(r);
  });

  it('uses plural grammar for several unknown keys and disrupted entities', () => {
    const one = report(chain, ['e', 'x1']);
    expect(one.summary.sentences.join(' ')).toContain(
      '1 requested entity key is not in the dataset and was ignored.',
    );
    const three = report(chain, ['e', 'x1', 'x2', 'x3']);
    expect(three.summary.sentences.join(' ')).toContain(
      '3 requested entity keys are not in the dataset and were ignored.',
    );
    const both = summarySentences({
      disrupted: 2,
      unknownDisrupted: 0,
      affectedEntities: 0,
      affectedRelationships: 0,
      dependencyPaths: 0,
    });
    expect(both.join(' ')).toContain('downstream from them');
  });

  it('reports substitute candidates sorted by key', () => {
    const w = mkWorld(
      [ent('s1', 'site'), ent('s2', 'site'), ent('s3', 'site'), ent('p', 'part')],
      [
        rel('r1', 'supplies', 's1', 'p'),
        rel('r2', 'supplies', 's3', 'p'),
        rel('r3', 'supplies', 's2', 'p'),
      ],
      ['supplies'],
    );
    const r = report(w, ['s1']);
    expect(r.alternatives.substitutes).toEqual([
      { disrupted: 's1', downstream: 'p', candidates: ['s2', 's3'] },
    ]);
  });

  it('throws when the result does not match the world', () => {
    const built = buildGraph(chain);
    if (!built.ok) throw new Error('bad graph');
    const result = computeScenarioResult(built.value.index, ['a'], chain.flowTypes);
    const other = mkWorld([ent('a', 'site')], [], ['supplies']);
    expect(() => buildReport(other, { scenarioId: null, generatedAt: null }, result)).toThrow(
      'not in the world',
    );
  });

  it('says so when no valid entity is disrupted', () => {
    const r = report(chain, ['nope']);
    expect(r.disrupted).toEqual([]);
    expect(r.summary.sentences[0]).toContain('nothing is affected');
    expectCounts(r);
  });

  it('keeps summary counts equal to list lengths over generated worlds', () => {
    const arb = fc
      .record({
        n: fc.integer({ min: 1, max: 12 }),
        edges: fc.array(
          fc.tuple(fc.nat(11), fc.nat(11), fc.constantFrom('supplies', 'ships', 'audits')),
          { maxLength: 30 },
        ),
        disrupted: fc.array(fc.nat(13), { maxLength: 4 }),
        synthetic: fc.boolean(),
      })
      .map(({ n, edges, disrupted, synthetic }) => {
        const entities = Array.from({ length: n }, (_, i) =>
          ent(`e${String(i).padStart(2, '0')}`, i % 3 === 0 ? 'site' : 'part'),
        );
        const relationships = edges
          .filter(([s, d]) => s < n && d < n)
          .map(([s, d, t], i) =>
            rel(
              `r${String(i).padStart(3, '0')}`,
              t,
              entities[s]?.key ?? '',
              entities[d]?.key ?? '',
            ),
          );
        return {
          world: mkWorld(entities, relationships, ['supplies', 'ships'], synthetic),
          disrupted: disrupted.map((i) => `e${String(i).padStart(2, '0')}`),
        };
      });
    fc.assert(
      fc.property(arb, ({ world, disrupted }) => {
        const r = report(world, disrupted);
        expectCounts(r);
        expect(allText(r).flatMap((t) => findForbiddenTerms(t))).toEqual([]);
        const hops = r.affectedByType.flatMap((g) =>
          g.entities.map((e) => [g.type, e.hops, e.key]),
        );
        expect(hops).toEqual([...hops].sort((a, b) => cmp(a, b)));
      }),
      { numRuns: 100 },
    );
  });

  it('contains no forbidden terms in any template variant or the glossary', () => {
    const texts: string[] = [...GLOSSARY.flatMap((g) => [g.term, g.explanation])];
    for (const disrupted of [0, 1, 2])
      for (const affected of [0, 1, 7])
        for (const unknown of [0, 1, 3])
          texts.push(
            ...summarySentences({
              disrupted,
              unknownDisrupted: unknown,
              affectedEntities: affected,
              affectedRelationships: affected,
              dependencyPaths: affected,
            }),
          );
    for (const r of [report(chain, ['a']), report(chain, ['e']), report(chain, ['x'])])
      texts.push(...allText(r));
    expect(texts.flatMap((t) => findForbiddenTerms(t))).toEqual([]);
  });

  it('defines the glossary terms with one line each', () => {
    const terms = GLOSSARY.map((g) => g.term);
    for (const t of [
      'Entity',
      'Relationship',
      'Hop',
      'Dependency path',
      'Flow type',
      'Connected groups',
    ])
      expect(terms).toContain(t);
    for (const g of GLOSSARY) expect(g.explanation).not.toContain('\n');
  });
});

const cmp = (a: unknown[], b: unknown[]): number => {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as string | number;
    const y = b[i] as string | number;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};

function computeScenarioResultFor(world: World, disrupted: string[]) {
  const built = buildGraph(world);
  if (!built.ok) throw new Error('bad graph');
  return computeScenarioResult(built.value.index, disrupted, world.flowTypes);
}

describe('sample dataset, disruption of bs-02', () => {
  const readCsv = (file: string): Record<string, string>[] => {
    const text = readFileSync(new URL(`../../data/sample/${file}`, import.meta.url), 'utf8');
    const [header, ...rows] = text.split('\n').filter((l) => l.length > 0);
    const cols = (header ?? '').split(',');
    return rows.map((row) => {
      const cells = row.split(',');
      return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
    });
  };
  const slug = (s: string): string => s.toLowerCase().replace(/\s+/g, '_');
  const col = (row: Record<string, string>, name: string): string => row[name] ?? '';
  const entities = readCsv('entities.csv').map((row) => ({
    ...ent(col(row, 'id'), slug(col(row, 'type'))),
    typeLabel: col(row, 'type'),
    name: col(row, 'name'),
  }));
  const relationships = readCsv('relationships.csv').map((row) => ({
    ...rel(
      col(row, 'relationship id'),
      slug(col(row, 'relationship type')),
      col(row, 'source id'),
      col(row, 'destination id'),
    ),
    typeLabel: col(row, 'relationship type'),
  }));
  const flow = [...new Set(relationships.map((r) => r.type))].sort();
  const world = mkWorld(entities, relationships, flow, true);

  it('reports 1 disrupted, 15 affected, 22 relationships and the synthetic limitation', () => {
    const r = report(world, ['bs-02']);
    expect(r.flowTypes).toHaveLength(6);
    expect(r.disrupted).toHaveLength(1);
    expect(r.summary.counts.affectedEntities).toBe(15);
    expect(r.affectedRelationships).toHaveLength(22);
    expect(r.limitations).toContain('This dataset is synthetic.');
    expect(r.limitations.some((l) => l.startsWith('Relationship types excluded'))).toBe(false);
    expect(r.summary.sentences.join(' ')).toContain('15 entities are affected');
    expectCounts(r);
    expect(allText(r).flatMap((t) => findForbiddenTerms(t))).toEqual([]);
  });
});
