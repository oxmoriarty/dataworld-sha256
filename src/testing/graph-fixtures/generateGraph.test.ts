import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../core/graph/buildGraph';
import { bfs, flowRelationships } from '../../core/graph/traversal';
import { findCycle, weakComponents } from '../../core/graph/structure';
import { ALL_FIXTURES, benchmarkSources, generateGraph } from './generateGraph';
import { referenceDepths } from './reference';

describe.each(ALL_FIXTURES)('fixture $name', (spec) => {
  const fixture = generateGraph(spec);

  it('has the exact node and relationship counts', () => {
    expect(fixture.entities).toHaveLength(spec.nodes);
    expect(fixture.relationships).toHaveLength(spec.relationships);
  });

  it('is deterministic for a seed and differs for another seed', () => {
    expect(generateGraph(spec)).toEqual(fixture);
    const other = generateGraph({ ...spec, seed: spec.seed + 1 });
    expect(other.relationships).not.toEqual(fixture.relationships);
  });

  it('is a valid graph with unique keys and unique (source, destination, type)', () => {
    const built = buildGraph(fixture);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const warnings = built.value.warnings.map((w) => w.code);
    expect(warnings).not.toContain('self_loop');
    expect(warnings).not.toContain('duplicate_relationship');
    expect(new Set(fixture.relationships.map((r) => r.key)).size).toBe(spec.relationships);
  });

  it('has realistic connectivity: types, hubs, cycles, isolated entities, one main component', () => {
    const built = buildGraph(fixture);
    if (!built.ok) throw new Error('invalid');
    const { index, warnings } = built.value;
    expect(new Set(fixture.relationships.map((r) => r.type))).toEqual(
      new Set(['supplies', 'ships_to', 'audits']),
    );
    expect(findCycle(index).hasCycle).toBe(true);
    const isolated = warnings.find((w) => w.code === 'isolated_entity');
    expect(isolated?.keys.length).toBeGreaterThan(0);
    const components = weakComponents(index).filter((c) => c.length > 1);
    expect(components).toHaveLength(1);
    const maxOut = Math.max(...[...index.out.values()].map((l) => l.length));
    expect(maxOut).toBeGreaterThan((3 * spec.relationships) / spec.nodes);
  });

  it('multi-source BFS agrees with the independent reference', () => {
    const built = buildGraph(fixture);
    if (!built.ok) throw new Error('invalid');
    const sources = benchmarkSources(fixture);
    expect(sources).toHaveLength(50);
    const result = bfs(built.value.index, sources, {
      filter: flowRelationships(fixture.flowTypes),
    });
    const expected = referenceDepths(fixture.relationships, sources, fixture.flowTypes);
    expect(new Map(result.depth)).toEqual(expected);
    expect(expected.size).toBeGreaterThan(spec.nodes / 2);
  });
});
