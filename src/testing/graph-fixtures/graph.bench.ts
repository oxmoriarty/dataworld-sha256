/**
 * Node benchmark for the P4 traversal algorithms (P4.3). Run with `npm run bench:graph`; it is
 * not part of `npm test`. Method: build the graph once, run each operation 5 warm-up times, then
 * 30 timed runs with `performance.now()`, and report the median, p95 and max. The assertion
 * compares the MEDIAN and the MAX of the multi-source BFS against the 200 ms limit (R-3.3
 * AC3, R-6.8). Every timed result is checked against the independent reference first.
 */
import { describe, expect, it } from 'vitest';
import { searchEntities } from '../../adapters/flow';
import { buildGraph } from '../../core/graph/buildGraph';
import type { GraphIndex } from '../../core/graph/graphIndex';
import { bfs, disruptionReach, flowRelationships, shortestPath } from '../../core/graph/traversal';
import {
  degreeStats,
  findCycle,
  subgraphByRelationshipTypes,
  topologicalLayers,
  weakComponents,
} from '../../core/graph/structure';
import { computeScenarioResult } from '../../core/simulation/compare';
import { propagate } from '../../core/simulation/propagate';
import { ALL_FIXTURES, LARGE_FIXTURE, benchmarkSources, generateGraph } from './generateGraph';
import { referenceDepths } from './reference';

export const NODE_LIMIT_MS = 200;
const WARMUP = 5;
const RUNS = 30;

interface Timing {
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

function time(fn: () => unknown): Timing {
  for (let i = 0; i < WARMUP; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return {
    median: samples[Math.floor(RUNS / 2)] ?? 0,
    p95: samples[Math.floor(RUNS * 0.95)] ?? 0,
    max: samples[RUNS - 1] ?? 0,
  };
}

function report(label: string, t: Timing): void {
  console.log(
    `bench ${label} median=${t.median.toFixed(2)}ms p95=${t.p95.toFixed(2)}ms max=${t.max.toFixed(2)}ms`,
  );
}

function graphOf(spec: (typeof ALL_FIXTURES)[number]): {
  index: GraphIndex;
  sources: string[];
  fixture: ReturnType<typeof generateGraph>;
} {
  const fixture = generateGraph(spec);
  const built = buildGraph({ entities: fixture.entities, relationships: fixture.relationships });
  if (!built.ok) throw new Error('fixture is not a valid graph');
  return { index: built.value.index, sources: benchmarkSources(fixture), fixture };
}

describe('graph benchmarks (Node)', () => {
  for (const spec of ALL_FIXTURES) {
    it(`multi-source BFS on ${spec.name} (${String(spec.nodes)} nodes, ${String(spec.relationships)} relationships)`, () => {
      const { index, sources, fixture } = graphOf(spec);
      const filter = flowRelationships(fixture.flowTypes);
      const result = bfs(index, sources, { filter });
      const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
      expect(new Map(result.depth)).toEqual(expected);
      expect(result.order.length).toBe(expected.size);

      const t = time(() => bfs(index, sources, { filter }));
      report(`bfs ${spec.name}`, t);
      if (spec === LARGE_FIXTURE) {
        expect(t.median).toBeLessThan(NODE_LIMIT_MS);
        expect(t.max).toBeLessThan(NODE_LIMIT_MS);
      }
    });
  }

  it('other traversal and structure operations on the large fixture', () => {
    const { index, sources, fixture } = graphOf(LARGE_FIXTURE);
    const filter = flowRelationships(fixture.flowTypes);
    const target = fixture.entities.find((e) => e.type === 'tier5')?.key ?? '';
    const ops: [string, () => unknown][] = [
      ['disruptionReach', () => disruptionReach(index, sources, { filter })],
      ['shortestPath', () => shortestPath(index, sources[0] ?? '', target, { filter })],
      ['weakComponents', () => weakComponents(index)],
      ['findCycle', () => findCycle(index)],
      ['topologicalLayers', () => topologicalLayers(index)],
      ['degreeStats', () => degreeStats(index)],
      ['subgraphByRelationshipTypes', () => subgraphByRelationshipTypes(index, fixture.flowTypes)],
    ];
    for (const [label, fn] of ops) {
      const t = time(fn);
      report(`${label} large`, t);
      expect(t.median).toBeLessThan(NODE_LIMIT_MS);
    }
  });
});

describe('full propagate benchmark (Node)', () => {
  it('propagate on the large fixture (affected, relationships, hops, paths) stays under 200 ms', () => {
    const { index, sources, fixture } = graphOf(LARGE_FIXTURE);
    const result = propagate(index, sources, fixture.flowTypes);
    // Check against the independent reference before timing.
    const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
    const sourceSet = new Set(sources);
    expect(result.affected.length).toBe(expected.size - sources.length);
    expect(result.hops.size).toBe(result.affected.length);
    expect(result.paths.size).toBe(result.affected.length);
    for (const key of result.affected) {
      expect(sourceSet.has(key)).toBe(false);
      expect(result.hops.get(key)).toBe(expected.get(key));
      const path = result.paths.get(key);
      expect(path?.relationships.length).toBe(expected.get(key));
      expect(sourceSet.has(path?.entities[0] ?? '')).toBe(true);
      expect(path?.entities.at(-1)).toBe(key);
    }
    const flow = new Set(fixture.flowTypes);
    const reached = new Set(expected.keys());
    const expectedRelationships = fixture.relationships
      .filter((r) => flow.has(r.type) && reached.has(r.source))
      .map((r) => r.key)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(result.affectedRelationships).toEqual(expectedRelationships);

    const t = time(() => propagate(index, sources, fixture.flowTypes));
    report(`propagate large affected=${String(result.affected.length)}`, t);
    expect(t.median).toBeLessThan(NODE_LIMIT_MS);
    expect(t.max).toBeLessThan(NODE_LIMIT_MS);
  });
});

describe('scenario result benchmark (Node)', () => {
  it('computeScenarioResult (propagate, alternatives, compare) on the large fixture stays under 200 ms', () => {
    const { index, sources, fixture } = graphOf(LARGE_FIXTURE);
    const result = computeScenarioResult(index, sources, fixture.flowTypes);
    const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
    expect(result.propagation.affected.length).toBe(expected.size - sources.length);
    expect(result.diff.entitiesChangedState.length).toBe(expected.size);
    expect(result.diff.sourceReachable.after).toBeLessThanOrEqual(
      result.diff.sourceReachable.before,
    );
    expect(result.alternatives.retainsUpstreamPath.size).toBe(result.propagation.affected.length);

    const t = time(() => computeScenarioResult(index, sources, fixture.flowTypes));
    report(`computeScenarioResult large affected=${String(result.propagation.affected.length)}`, t);
    expect(t.median).toBeLessThan(NODE_LIMIT_MS);
    expect(t.max).toBeLessThan(NODE_LIMIT_MS);
  });
});

/** R-4.5 AC2: search over 5,000 entities responds within 100 ms (debounce excluded). */
export const SEARCH_LIMIT_MS = 100;

describe('entity search benchmark (Node)', () => {
  it('searches the 5,000-entity fixture within 100 ms', () => {
    const { entities } = generateGraph(LARGE_FIXTURE);
    expect(entities.length).toBe(5000);
    // A broad query (substring of most keys and names), a narrow one and a miss.
    const queries = [
      'e',
      entities[2500]?.name.slice(0, 4) ?? 'a',
      entities[4999]?.key ?? 'k',
      'zzzz',
    ];
    for (const q of queries) {
      const out = searchEntities(entities, q);
      expect(out.results.length).toBeLessThanOrEqual(out.total);
      const t = time(() => searchEntities(entities, q));
      report(`search large q=${JSON.stringify(q)} total=${String(out.total)}`, t);
      expect(t.median).toBeLessThan(SEARCH_LIMIT_MS);
      expect(t.max).toBeLessThan(SEARCH_LIMIT_MS);
    }
  });
});
