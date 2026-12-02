/**
 * E2e-only hook (P4.3): lets Playwright time multi-source BFS in a real browser on the generated
 * 5,000-node fixture. Like the CSV hook it exists only in `vite build --mode e2e`. Timing
 * covers the algorithm only: fixture generation and index building happen before the clock starts.
 */
import { buildGraph } from '../../core/graph/buildGraph';
import { computeScenarioResult } from '../../core/simulation/compare';
import { propagate } from '../../core/simulation/propagate';
import { bfs, flowRelationships } from '../../core/graph/traversal';
import { LARGE_FIXTURE, benchmarkSources, generateGraph } from '../graph-fixtures/generateGraph';
import { referenceDepths } from '../graph-fixtures/reference';

export const E2E_GRAPH_HOOK_NAME = '__DW_E2E_GRAPH__';

export interface GraphBenchResult {
  nodes: number;
  relationships: number;
  seed: number;
  sources: number;
  warmup: number;
  runs: number;
  reached: number;
  matchesReference: boolean;
  samplesMs: number[];
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  userAgent: string;
}

export interface E2eGraphHook {
  run: (warmup: number, runs: number) => GraphBenchResult;
  runPropagate: (warmup: number, runs: number) => GraphBenchResult;
  runScenarioResult: (warmup: number, runs: number) => GraphBenchResult;
}

function run(warmup: number, runs: number): GraphBenchResult {
  const fixture = generateGraph(LARGE_FIXTURE);
  const built = buildGraph({ entities: fixture.entities, relationships: fixture.relationships });
  if (!built.ok) throw new Error('fixture is not a valid graph');
  const { index } = built.value;
  const sources = benchmarkSources(fixture);
  const filter = flowRelationships(fixture.flowTypes);
  const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
  const first = bfs(index, sources, { filter });
  let matches = first.depth.size === expected.size;
  for (const [key, d] of first.depth) if (expected.get(key) !== d) matches = false;

  for (let i = 0; i < warmup; i++) bfs(index, sources, { filter });
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    bfs(index, sources, { filter });
    samples.push(performance.now() - start);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    nodes: fixture.entities.length,
    relationships: fixture.relationships.length,
    seed: LARGE_FIXTURE.seed,
    sources: sources.length,
    warmup,
    runs,
    reached: first.order.length,
    matchesReference: matches,
    samplesMs: samples.map((s) => Math.round(s * 100) / 100),
    medianMs: sorted[Math.floor(runs / 2)] ?? 0,
    p95Ms: sorted[Math.floor(runs * 0.95)] ?? 0,
    maxMs: sorted[runs - 1] ?? 0,
    userAgent: navigator.userAgent,
  };
}

/** Full propagate (affected, relationships, hops, paths); verified against the reference first. */
function runPropagate(warmup: number, runs: number): GraphBenchResult {
  const fixture = generateGraph(LARGE_FIXTURE);
  const built = buildGraph({ entities: fixture.entities, relationships: fixture.relationships });
  if (!built.ok) throw new Error('fixture is not a valid graph');
  const { index } = built.value;
  const sources = benchmarkSources(fixture);
  const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
  const first = propagate(index, sources, fixture.flowTypes);
  let matches =
    first.affected.length === expected.size - sources.length &&
    first.hops.size === first.affected.length &&
    first.paths.size === first.affected.length;
  for (const key of first.affected) {
    if (first.hops.get(key) !== expected.get(key)) matches = false;
    if (first.paths.get(key)?.relationships.length !== expected.get(key)) matches = false;
  }

  for (let i = 0; i < warmup; i++) propagate(index, sources, fixture.flowTypes);
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    propagate(index, sources, fixture.flowTypes);
    samples.push(performance.now() - start);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    nodes: fixture.entities.length,
    relationships: fixture.relationships.length,
    seed: LARGE_FIXTURE.seed,
    sources: sources.length,
    warmup,
    runs,
    reached: first.affected.length + first.disrupted.length,
    matchesReference: matches,
    samplesMs: samples.map((s) => Math.round(s * 100) / 100),
    medianMs: sorted[Math.floor(runs / 2)] ?? 0,
    p95Ms: sorted[Math.floor(runs * 0.95)] ?? 0,
    maxMs: sorted[runs - 1] ?? 0,
    userAgent: navigator.userAgent,
  };
}

/** Full scenario result (propagate, alternatives, compare); checked against the reference first. */
function runScenarioResult(warmup: number, runs: number): GraphBenchResult {
  const fixture = generateGraph(LARGE_FIXTURE);
  const built = buildGraph({ entities: fixture.entities, relationships: fixture.relationships });
  if (!built.ok) throw new Error('fixture is not a valid graph');
  const { index } = built.value;
  const sources = benchmarkSources(fixture);
  const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
  const first = computeScenarioResult(index, sources, fixture.flowTypes);
  const affected = first.propagation.affected;
  let matches =
    affected.length === expected.size - sources.length &&
    first.diff.entitiesChangedState.length === expected.size &&
    first.alternatives.retainsUpstreamPath.size === affected.length;
  for (const key of affected) {
    if (first.propagation.hops.get(key) !== expected.get(key)) matches = false;
  }

  for (let i = 0; i < warmup; i++) computeScenarioResult(index, sources, fixture.flowTypes);
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    computeScenarioResult(index, sources, fixture.flowTypes);
    samples.push(performance.now() - start);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    nodes: fixture.entities.length,
    relationships: fixture.relationships.length,
    seed: LARGE_FIXTURE.seed,
    sources: sources.length,
    warmup,
    runs,
    reached: affected.length + first.propagation.disrupted.length,
    matchesReference: matches,
    samplesMs: samples.map((s) => Math.round(s * 100) / 100),
    medianMs: sorted[Math.floor(runs / 2)] ?? 0,
    p95Ms: sorted[Math.floor(runs * 0.95)] ?? 0,
    maxMs: sorted[runs - 1] ?? 0,
    userAgent: navigator.userAgent,
  };
}

export function installE2eGraph(target: Window): void {
  const hook: E2eGraphHook = { run, runPropagate, runScenarioResult };
  Object.defineProperty(target, E2E_GRAPH_HOOK_NAME, { value: hook, configurable: true });
}
